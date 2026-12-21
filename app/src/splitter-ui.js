// Split-Finder in der App: fragt die DB direkt vom Handy aus ab (über CapacitorHttp,
// damit der Browser-Schutz CORS nicht greift). Logik: ../../splitter/split.js
import {createClient} from 'db-vendo-client';
import {data as loyaltyCards} from 'db-vendo-client/format/loyalty-cards.js';
import {profile as dbnav} from 'db-vendo-client/p/dbnav/index.js';
import {profile as dbweb} from 'db-vendo-client/p/dbweb/index.js';
import {profile as db} from 'db-vendo-client/p/db/index.js';
import {findSplit} from '../../splitter/split.js';
import {withWebTransport} from '../../splitter/web-transport.js';
import {webAvailable, webTransport, resetWeb} from './bahnweb.js';

const PROFILES = {dbnav, dbweb, db};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const eur = (v) => v == null ? '–' : v.toLocaleString('de-DE', {style: 'currency', currency: 'EUR'});
const time = (iso) => iso ? new Date(iso).toLocaleString('de-DE', {weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '';

const clients = {};
function client() {
	const name = $('#sProfile').value;
	localStorage.setItem('splitProfile2', name);
	// enrichStations: false, weil die Stationsliste nur unter Node.js funktioniert
	const profile = name === 'web' ? withWebTransport(dbweb, webTransport) : PROFILES[name];
	clients[name] ||= createClient(profile, 'bahn-tools-app', {enrichStations: false});
	return clients[name];
}

function queryOpts() {
	const opts = {firstClass: $('#sKlasse').value === '1'};
	const bc = $('#sBahncard').value;
	if (bc) opts.loyaltyCard = {type: loyaltyCards.BAHNCARD, discount: Number(bc), class: opts.firstClass ? 1 : 2};
	return opts;
}

function friendlyError(err) {
	const msg = err?.message || String(err);
	const code = err?.response?.status;
	if (code === 403 || code === 452 || code === 429) {
		if ($('#sProfile').value === 'web') resetWeb().catch(() => {});
		return `Die DB hat die Anfrage abgelehnt (${code}). Später nochmal versuchen oder unter „Schnittstelle“ eine andere wählen.`;
	}
	if (/Failed to fetch|NetworkError|network/i.test(msg)) return 'Keine Verbindung zur DB-Schnittstelle. Internet prüfen oder unter „Schnittstelle“ eine andere wählen.';
	return msg;
}

export function initSplitter() {
	const picked = {sFrom: null, sTo: null};
	let journeys = [];
	let cancelled = false;
	let logLines = [];

	if (!webAvailable) $('#sProfile option[value="web"]').disabled = true;
	$('#sProfile').value = localStorage.getItem('splitProfile2') || (webAvailable ? 'web' : 'dbnav');
	const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0);
	$('#sWhen').value = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

	for (const key of ['sFrom', 'sTo']) {
		const input = $('#' + key);
		const box = input.nextElementSibling;
		let timer;
		input.addEventListener('input', () => {
			picked[key] = null;
			clearTimeout(timer);
			timer = setTimeout(async () => {
				const q = input.value.trim();
				if (q.length < 2) { box.hidden = true; return; }
				try {
					const list = (await client().locations(q, {results: 8, stops: true, addresses: false, poi: false})).filter((l) => l.id);
					box.innerHTML = list.map((l) => `<div data-id="${esc(l.id)}">${esc(l.name)}</div>`).join('');
					box.hidden = list.length === 0;
				} catch (err) {
					box.innerHTML = `<div>${esc(friendlyError(err))}</div>`;
					box.hidden = false;
				}
			}, 350);
		});
		box.addEventListener('click', (e) => {
			const el = e.target.closest('div[data-id]');
			if (!el) return;
			picked[key] = el.dataset.id;
			input.value = el.textContent;
			box.hidden = true;
		});
		input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 250));
	}

	$('#sSearch').addEventListener('click', async () => {
		if (!picked.sFrom || !picked.sTo) { alert('Bitte Start und Ziel aus der Vorschlagsliste wählen.'); return; }
		const btn = $('#sSearch');
		btn.disabled = true; btn.textContent = 'Suche …';
		$('#sResultCard').hidden = true; $('#sProgressCard').hidden = true;
		try {
			const opts = queryOpts();
			const r = await client().journeys(picked.sFrom, picked.sTo, {...opts, departure: new Date($('#sWhen').value), stopovers: true, results: 6});
			journeys = (r.journeys || []).map((j) => ({journey: j, opts}));
			$('#sJourneys').innerHTML = journeys.length ? journeys.map(({journey: j}, i) => {
				const rides = j.legs.filter((l) => !l.walking && l.line);
				return `<div class="journey">
					<div>
						<div><b>${time(j.legs[0].plannedDeparture)}</b> → ${time(j.legs[j.legs.length - 1].plannedArrival)}</div>
						<div class="muted">${esc(rides.map((l) => l.line.name).join(', '))} · ${Math.max(rides.length - 1, 0)} Umstieg(e)</div>
					</div>
					<div style="text-align:right">
						<div class="price">${j.price?.partialFare ? 'Teilpreis' : eur(j.price?.amount)}</div>
						<button class="secondary" data-i="${i}">Split prüfen</button>
					</div>
				</div>`;
			}).join('') : '<p class="muted">Keine Verbindungen gefunden.</p>';
			$('#sJourneysCard').hidden = false;
		} catch (err) {
			alert('Fehler bei der Suche: ' + friendlyError(err));
		} finally {
			btn.disabled = false; btn.textContent = 'Verbindungen suchen';
		}
	});

	$('#sCancel').addEventListener('click', () => { cancelled = true; });

	// Protokoll in die Zwischenablage, z. B. um es zur Fehlersuche weiterzugeben
	$('#sCopy').addEventListener('click', async () => {
		const text = logLines.join('\n');
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			const ta = document.createElement('textarea');
			ta.value = text;
			document.body.appendChild(ta);
			ta.select();
			document.execCommand('copy');
			ta.remove();
		}
		$('#sCopy').textContent = 'Kopiert';
		setTimeout(() => { $('#sCopy').textContent = 'Protokoll kopieren'; }, 2000);
	});

	async function runSplit(idx, resume) {
		const entry = journeys[idx];
		entry.cache ||= new Map(); // bereits geprüfte Teilstücke dieser Verbindung
		cancelled = false;
		document.querySelectorAll('#sJourneys button, #sResult button').forEach((b) => { b.disabled = true; });
		$('#sResultCard').hidden = true;
		$('#sProgressCard').hidden = false;
		if (!resume) { $('#log').innerHTML = ''; logLines = []; }
		$('#sProgress').value = 0;
		const web = $('#sProfile').value === 'web';
		const eurTxt = (p) => p ? `${eur(p.amount)}${p.partialFare ? ' (Teilpreis)' : ''}` : 'ohne Preis';
		const log = (line) => { logLines.push(line); $('#log').insertAdjacentHTML('afterbegin', `<div>${esc(line)}</div>`); };
		log(`${resume ? 'Fortsetzen' : 'Start'} ${new Date().toLocaleTimeString('de-DE')}, Schnittstelle: ${$('#sProfile').value}`);
		try {
			const result = await findSplit(client(), entry.journey, {
				maxStops: Math.min(Math.max(Number($('#sMax').value) || 6, 2), 20),
				queryOpts: entry.opts,
				cache: entry.cache,
				shouldStop: () => cancelled,
				// Im App-Browser langsamer fragen, damit es wie normales Suchen bleibt
				delayMs: web ? 2500 : 1200,
				onBlocked: web ? resetWeb : async () => {},
			}, (ev) => {
				if (ev.type === 'start') {
					$('#sProgressText').textContent = `${ev.nodes.length} Trennpunkte, ${ev.requests} Anfragen offen …`;
					$('#sProgress').max = ev.requests || 1;
					log(`Verbindung: ${eurTxt(ev.journeyPrice)}; Trennpunkte: ${ev.nodes.join(', ')}; schon geprüft: ${ev.cached}, offen: ${ev.requests}`);
				} else if (ev.type === 'blocked') {
					log(`${ev.label}: abgelehnt (HTTP ${ev.code}). Die DB lässt gerade keine weiteren Abfragen zu, Suche pausiert.`);
				} else if (ev.type === 'pair') {
					$('#sProgress').value = ev.done;
					$('#sProgressText').textContent = `Anfrage ${ev.done} von ${ev.total}`;
					log(`${ev.label}: ${ev.price != null ? eur(ev.price) : ev.status}`);
				}
			});
			log(`Ergebnis: durchgehend ${eur(result.direct)}, beste Kombination ${eur(result.best)}${result.complete ? '' : `, offen: ${result.open.length}`}`);
			showResult(result, idx);
			$('#sProgressText').textContent = result.complete ? 'Fertig.' : 'Pausiert, Teilergebnis unten.';
		} catch (err) {
			$('#sProgressText').textContent = cancelled ? 'Abgebrochen.' : 'Fehler: ' + friendlyError(err);
			logLines.push('Abbruch: ' + (err?.message || String(err)));
		} finally {
			document.querySelectorAll('#sJourneys button, #sResult button').forEach((b) => { b.disabled = false; });
		}
	}

	$('#sJourneys').addEventListener('click', (e) => {
		const btn = e.target.closest('button[data-i]');
		if (btn) runSplit(Number(btn.dataset.i), false);
	});
	$('#sResult').addEventListener('click', (e) => {
		const btn = e.target.closest('button[data-resume]');
		if (btn) runSplit(Number(btn.dataset.resume), true);
	});
}

function showResult(r, idx) {
	let html = '';
	if (!r.complete) {
		html += `<p class="warn">Teilergebnis: ${r.open.length} Teilstück(e) noch nicht geprüft${r.blocked ? ', weil die DB weitere Abfragen gerade ablehnt' : ''}. In einigen Minuten „Fortsetzen“ tippen; bereits geprüfte Preise werden nicht erneut abgefragt.</p>
			<button class="secondary" data-resume="${idx}" style="margin-bottom:10px">Fortsetzen</button>`;
	}
	if (r.best == null) {
		html += '<p>Noch keine vollständige Kombination mit Preisen.</p>';
	} else if (r.segments.length <= 1 || (r.saving != null && r.saving <= 0)) {
		html += `<p class="big">${r.complete ? 'Kein Split günstiger.' : 'Bisher kein Split günstiger.'}</p><p>Durchgehender Preis: <b>${eur(r.direct)}</b></p>`;
	} else {
		html += (r.direct != null
			? `<p class="big ok">${eur(r.best)} statt ${eur(r.direct)} (${eur(r.saving)} gespart)</p>`
			: `<p class="big">${eur(r.best)}</p><p class="warn">Für die Gesamtstrecke gab es keinen Preis zum Vergleich.</p>`) +
			`<p class="muted">${r.segments.length} Einzeltickets, jeweils mit genau diesen Zügen buchen:</p>` +
			r.segments.map((s, i) => `<div class="seg">
				<div class="row" style="justify-content:space-between"><b>${i + 1}. ${esc(s.from)} → ${esc(s.to)}</b><span class="price">${eur(s.price)}</span></div>
				<div class="muted">${time(s.departure)} → ${time(s.arrival)} · ${esc(s.trains.join(', '))}</div>
			</div>`).join('');
	}
	html += `<p class="note">Trennpunkte: ${esc(r.consideredStops.join(', '))}</p>`;
	if (!r.complete) html += `<p class="note">Noch offen: ${esc(r.open.join('; '))}</p>`;
	$('#sResult').innerHTML = html;
	$('#sResultCard').hidden = false;
}
