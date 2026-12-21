// Gemeinsame Oberfläche des Ticket-Trackers für Web-App (tracker/web.js)
// und Android-App (app/src/main.js). Was je Plattform anders ist
// (Dateien speichern, PDF zeigen, Erinnerungen), kommt über `platform`.
import {extractText, parseTicketText} from './pdf-parse.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const de = (d) => d.toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit', year: 'numeric'});

// ---------- Kalender (.ics) ----------
// Lokale Uhrzeit ohne Zeitzone ("floating"), damit 9:00 überall 9:00 bleibt.
function icsDate(d, hour = 9, minute = 0) {
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(hour)}${p(minute)}00`;
}
function icsEscape(s) { return String(s).replace(/([\\,;])/g, '\\$1').replace(/\n/g, '\\n'); }
export function icsFor(C, tickets) {
	const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const today = new Date(new Date().toDateString());
	const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//offene-bahntickets//DE', 'CALSCALE:GREGORIAN'];
	for (const t of tickets) {
		const d = C.dates(t);
		const route = `${t.from} → ${t.to}`;
		const desc = `Ticket mit aufgehobener Zugbindung. Reisedatum ${de(d.travel)}, nutzbar bis ${de(d.expiry)}.` + (t.orderNo ? ` Auftragsnr. ${t.orderNo}.` : '');
		const events = [
			{key: 'half', date: d.halfYear, summary: `Offenes Bahnticket: ${route}`},
			{key: 'soon', date: d.soon, summary: `Bahnticket läuft in ${C.REMIND_DAYS_BEFORE_EXPIRY} Tagen ab: ${route}`},
		];
		for (const ev of events) {
			if (ev.date < today) continue; // Vergangenes nicht exportieren
			lines.push('BEGIN:VEVENT', `UID:${t.id}-${ev.key}@offene-bahntickets`, `DTSTAMP:${stamp}`,
				`DTSTART:${icsDate(ev.date, 9)}`, `DTEND:${icsDate(ev.date, 9, 15)}`,
				`SUMMARY:${icsEscape(ev.summary)}`, `DESCRIPTION:${icsEscape(desc)}`,
				'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(ev.summary)}`, 'TRIGGER:PT0M', 'END:VALARM',
				'END:VEVENT');
		}
	}
	lines.push('END:VCALENDAR');
	return lines.join('\r\n') + '\r\n';
}

/**
 * platform = {
 *   download(content: string, name, mimeType)   Datei speichern bzw. teilen
 *   openPdf(blob)                               PDF anzeigen
 *   notifyStatus(): Promise<{text, button}>     Text der Erinnerungs-Karte; button=false blendet "erlauben" aus
 *   requestNotify(): Promise<void>              Mitteilungen erlauben
 *   onChange(allTickets): Promise<void>         nach jeder Änderung (z. B. Erinnerungen neu planen)
 * }
 */
export function initTracker(C, platform) {
	const form = $('#form');
	let filter = 'offen';
	let pendingPdf = null; // {blob, name}

	async function changed() {
		const all = await C.getAll();
		try { await platform.onChange(all); } catch (err) { console.warn('Erinnerungen nicht aktualisiert', err); }
		render();
	}

	// ---------- Liste ----------
	async function render() {
		const all = await C.getAll();
		const list = all
			.filter((t) => filter === 'alle' || t.status === filter)
			.sort((a, b) => C.dates(a).expiry - C.dates(b).expiry);
		if (!list.length) {
			$('#list').innerHTML = `<p class="muted">${filter === 'offen' ? 'Keine offenen Tickets.' : 'Keine Einträge.'}</p>`;
		} else {
			$('#list').innerHTML = list.map((t) => {
				const d = C.dates(t);
				const left = C.daysLeft(t);
				let badge;
				if (t.status === 'genutzt') badge = `<span class="badge ok">genutzt${t.usedDate ? ' am ' + de(C.parseDay(t.usedDate)) : ''}</span>`;
				else if (left < 0) badge = '<span class="badge bad">abgelaufen</span>';
				else if (left <= C.REMIND_DAYS_BEFORE_EXPIRY) badge = `<span class="badge bad">noch ${left} Tage</span>`;
				else if (new Date() >= d.halfYear) badge = `<span class="badge warn">noch ${left} Tage</span>`;
				else badge = `<span class="badge ok">noch ${left} Tage</span>`;
				return `<div class="ticket" data-id="${t.id}">
					<div class="row" style="justify-content:space-between">
						<span class="route">${esc(t.from)} → ${esc(t.to)}</span>${badge}
					</div>
					<div class="muted">Reisedatum ${de(d.travel)} · gültig bis ${de(d.expiry)} · ${esc(t.ticketType)}, ${t.klasse}. Kl.${t.price ? ' · ' + Number(t.price).toLocaleString('de-DE', {style: 'currency', currency: 'EUR'}) : ''}</div>
					${t.orderNo ? `<div class="muted">Auftragsnr. ${esc(t.orderNo)}</div>` : ''}
					${t.reason ? `<div class="muted">Grund: ${esc(t.reason)}</div>` : ''}
					${t.notes ? `<div class="muted">${esc(t.notes)}</div>` : ''}
					<div class="row" style="margin-top:8px">
						${t.status === 'offen' ? '<button data-act="used">Als genutzt markieren</button>' : '<button class="plain" data-act="reopen">Wieder offen</button>'}
						${t.pdf ? '<button class="secondary" data-act="pdf">PDF</button>' : ''}
						${t.status === 'offen' ? '<button class="secondary" data-act="ics">Kalender</button>' : ''}
						<button class="plain" data-act="edit">Bearbeiten</button>
						<button class="plain" data-act="del">Löschen</button>
					</div>
				</div>`;
			}).join('');
		}
		await updateNotifyCard(all);
	}

	document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
		filter = b.dataset.filter;
		document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
		render();
	}));

	$('#list').addEventListener('click', async (e) => {
		const btn = e.target.closest('button[data-act]');
		if (!btn) return;
		const id = btn.closest('.ticket').dataset.id;
		const t = (await C.getAll()).find((x) => x.id === id);
		if (!t) return;
		const act = btn.dataset.act;
		if (act === 'pdf') return platform.openPdf(t.pdf);
		if (act === 'ics') return platform.download(icsFor(C, [t]), `bahnticket-${t.travelDate}.ics`, 'text/calendar');
		if (act === 'edit') return openForm(t);
		if (act === 'used') { t.status = 'genutzt'; t.usedDate = C.fmtDay(new Date()); await C.put(t); }
		if (act === 'reopen') { t.status = 'offen'; delete t.usedDate; await C.put(t); }
		if (act === 'del') {
			if (!confirm(`Ticket ${t.from} → ${t.to} löschen?`)) return;
			await C.remove(id);
		}
		changed();
	});

	// ---------- Formular ----------
	function openForm(t = null) {
		form.reset();
		pendingPdf = null;
		$('#pdf').value = '';
		$('#pdfStatus').textContent = '';
		$('#rawBox').hidden = true;
		$('#formTitle').textContent = t ? 'Ticket bearbeiten' : 'Ticket hinzufügen';
		if (t) for (const [k, v] of Object.entries(t)) if (form.elements[k] && typeof v !== 'object') form.elements[k].value = v ?? '';
		$('#formCard').hidden = false;
		$('#formCard').scrollIntoView({behavior: 'smooth'});
	}
	$('#addBtn').addEventListener('click', () => openForm());
	$('#cancelBtn').addEventListener('click', () => { $('#formCard').hidden = true; });

	$('#pdf').addEventListener('change', async (e) => {
		const file = e.target.files[0];
		if (!file) return;
		pendingPdf = {blob: file, name: file.name};
		$('#pdfStatus').textContent = 'Lese PDF …';
		try {
			const text = await extractText(file);
			const found = parseTicketText(text);
			$('#raw').textContent = text || '(kein Text gefunden, evtl. ein gescanntes Bild)';
			$('#rawBox').hidden = false;
			const keys = Object.keys(found);
			for (const k of keys) if (form.elements[k] && !form.elements[k].value) form.elements[k].value = found[k];
			$('#pdfStatus').textContent = keys.length
				? `Erkannt: ${keys.length} Feld(er). Bitte prüfen und fehlende Angaben ergänzen. Das PDF wird mitgespeichert.`
				: 'Keine Felder erkannt. Bitte von Hand ausfüllen; das PDF wird trotzdem mitgespeichert.';
		} catch (err) {
			$('#pdfStatus').textContent = 'PDF konnte nicht gelesen werden: ' + err.message;
		}
	});

	form.addEventListener('submit', async (e) => {
		e.preventDefault();
		const data = Object.fromEntries(new FormData(form));
		const all = await C.getAll();
		const old = all.find((x) => x.id === data.id);
		const t = {
			...(old || {status: 'offen', createdAt: new Date().toISOString(), notified: {}}),
			...data,
			id: data.id || crypto.randomUUID(),
			price: data.price ? String(data.price).replace(',', '.') : '',
		};
		// Reisedatum geändert: Erinnerungen neu berechnen
		if (old && old.travelDate !== t.travelDate) t.notified = {};
		if (pendingPdf) { t.pdf = pendingPdf.blob; t.pdfName = pendingPdf.name; }
		await C.put(t);
		$('#formCard').hidden = true;
		requestPersistence();
		changed();
	});

	// ---------- Erinnerungen ----------
	async function updateNotifyCard(all) {
		const open = all.filter((t) => t.status === 'offen');
		$('#notifyCard').hidden = open.length === 0;
		const s = await platform.notifyStatus();
		$('#notifyText').textContent = s.text;
		$('#notifyBtn').hidden = !s.button;
	}
	$('#notifyBtn').addEventListener('click', async () => {
		await platform.requestNotify();
		changed();
	});
	$('#icsAllBtn').addEventListener('click', async () => {
		const open = (await C.getAll()).filter((t) => t.status === 'offen');
		platform.download(icsFor(C, open), 'offene-bahntickets.ics', 'text/calendar');
	});

	// ---------- Sicherung ----------
	const blobToDataUrl = (b) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
	$('#exportBtn').addEventListener('click', async () => {
		const all = await C.getAll();
		const out = await Promise.all(all.map(async (t) => ({...t, pdf: t.pdf ? await blobToDataUrl(t.pdf) : undefined})));
		platform.download(JSON.stringify({app: 'offene-bahntickets', version: 1, exportedAt: new Date().toISOString(), tickets: out}, null, 1),
			`bahntickets-sicherung-${C.fmtDay(new Date())}.json`, 'application/json');
	});
	$('#importBtn').addEventListener('click', () => $('#importFile').click());
	$('#importFile').addEventListener('change', async (e) => {
		const file = e.target.files[0];
		if (!file) return;
		try {
			const data = JSON.parse(await file.text());
			if (!Array.isArray(data.tickets)) throw new Error('keine Ticketliste in der Datei');
			for (const t of data.tickets) {
				if (t.pdf) t.pdf = await (await fetch(t.pdf)).blob();
				await C.put(t);
			}
			alert(`${data.tickets.length} Tickets eingespielt.`);
		} catch (err) { alert('Sicherung konnte nicht gelesen werden: ' + err.message); }
		e.target.value = '';
		changed();
	});

	// Browser bitten, die Daten nicht automatisch zu löschen
	async function requestPersistence() {
		if (navigator.storage?.persist) { try { await navigator.storage.persist(); } catch {} }
	}

	changed();
	return {refresh: changed};
}
