// Kernlogik des Split-Ticket-Finders.
// Idee: Für eine gewählte Verbindung A -> Z werden Preise für Teilstrecken
// zwischen Halten derselben Züge abgefragt. Danach wird per dynamischer
// Programmierung die günstigste lückenlose Kombination gesucht.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const isRide = (leg) => !leg.walking && leg.line;

const lineKey = (leg) => {
	const l = leg.line || {};
	// Zugname (z. B. "ICE 597") ist über alle Profile am stabilsten.
	return String(l.name || l.fahrtNr || l.id || '').replace(/\s+/g, ' ').trim().toUpperCase();
};

const t = (iso) => (iso ? new Date(iso).getTime() : NaN);

// Halte entlang der Verbindung als mögliche Trennpunkte.
// Gleiche Station am Umstieg wird zu einem Knoten zusammengefasst.
function buildNodes(journey) {
	const nodes = [];
	journey.legs.forEach((leg, legIndex) => {
		if (!isRide(leg)) return;
		const stopovers = (leg.stopovers && leg.stopovers.length)
			? leg.stopovers
			: [
				{stop: leg.origin, plannedDeparture: leg.plannedDeparture},
				{stop: leg.destination, plannedArrival: leg.plannedArrival},
			];
		stopovers.forEach((so, i) => {
			if (so.cancelled) return;
			const isFirst = i === 0;
			const isLast = i === stopovers.length - 1;
			const prev = nodes[nodes.length - 1];
			if (isFirst && prev && prev.stop.id === so.stop.id) {
				// Umstieg am selben Bahnhof
				prev.plannedDeparture = so.plannedDeparture || leg.plannedDeparture;
				prev.departLeg = legIndex;
				prev.transfer = true;
				return;
			}
			nodes.push({
				stop: {id: so.stop.id, name: so.stop.name},
				plannedArrival: isFirst ? null : (so.plannedArrival || (isLast ? leg.plannedArrival : null)),
				plannedDeparture: isLast ? null : (so.plannedDeparture || (isFirst ? leg.plannedDeparture : null)),
				arriveLeg: isFirst ? null : legIndex,
				departLeg: isLast ? null : legIndex,
				boundary: isFirst || isLast,
				longDistance: ['nationalExpress', 'national'].includes(leg.line.product),
			});
		});
	});
	// Fußwege zwischen verschiedenen Bahnhöfen: beide Enden sind Knoten,
	// die Strecke dazwischen kostet nichts.
	return nodes;
}

// Begrenzt die Zahl der Knoten, damit die Zahl der Anfragen beherrschbar bleibt
// (n Knoten => n*(n-1)/2 Anfragen).
function selectNodes(nodes, maxStops) {
	if (nodes.length <= maxStops) return nodes.map((n, i) => ({...n, idx: i}));
	const keep = new Set();
	nodes.forEach((n, i) => {
		if (i === 0 || i === nodes.length - 1 || n.transfer || n.boundary) keep.add(i);
	});
	// Danach Fernverkehrshalte, gleichmäßig verteilt, dann übrige Halte.
	const fill = (candidates) => {
		const free = maxStops - keep.size;
		if (free <= 0 || candidates.length === 0) return;
		if (candidates.length <= free) { candidates.forEach((i) => keep.add(i)); return; }
		for (let k = 0; k < free; k++) {
			keep.add(candidates[Math.round((k + 0.5) * candidates.length / free - 0.5)]);
		}
	};
	const rest = nodes.map((_, i) => i).filter((i) => !keep.has(i));
	fill(rest.filter((i) => nodes[i].longDistance));
	fill(nodes.map((_, i) => i).filter((i) => !keep.has(i)));
	// Start, Ziel und Umstiege bleiben immer erhalten, auch wenn das maxStops überschreitet.
	return [...keep].sort((a, b) => a - b).map((i) => ({...nodes[i], idx: i}));
}

// Welche Züge (Reihenfolge) fährt man zwischen Knoten a und b in der Originalverbindung?
function expectedTrains(journey, a, b) {
	const keys = [];
	for (let li = a.departLeg; li !== null && li <= b.arriveLeg; li++) {
		const leg = journey.legs[li];
		if (leg && isRide(leg)) keys.push(lineKey(leg));
	}
	return keys;
}

// Im Deutschlandticket enthalten: Nahverkehr (RE/RB/S-Bahn/U-Bahn/Tram/Bus/Fähre).
// Nicht enthalten: ICE, IC/EC, IR/FlixTrain ("regionalExpress" in db-vendo-client), Rufbus/Taxi.
// Einzelne Ausnahmen (z. B. zuschlagpflichtige Sonderzüge) erkennt die App nicht.
const DTICKET_PRODUCTS = new Set(['regional', 'suburban', 'subway', 'tram', 'bus', 'ferry']);

function ridesBetween(journey, a, b) {
	const rides = [];
	for (let li = a.departLeg; li !== null && li <= b.arriveLeg; li++) {
		const leg = journey.legs[li];
		if (leg && isRide(leg)) rides.push(leg);
	}
	return rides;
}

const coveredByDTicket = (journey, a, b) => {
	if (a.departLeg === null || b.arriveLeg === null) return false;
	const rides = ridesBetween(journey, a, b);
	return rides.length > 0 && rides.every((l) => DTICKET_PRODUCTS.has(l.line.product));
};

// Teilstücke nur mit Nahverkehr kosten mit Deutschlandticket nichts: ohne Abfrage eintragen.
function fillDTicket(journey, prep, cache) {
	const {nodes, pairs, keyOf} = prep;
	for (const [i, j] of pairs) {
		const key = keyOf(nodes[i], nodes[j]);
		if (!cache.has(key) && coveredByDTicket(journey, nodes[i], nodes[j])) {
			cache.set(key, {price: 0, status: 'Deutschlandticket'});
		}
	}
}

// Passt eine gefundene Verbindung zu denselben Zügen und derselben Abfahrtszeit?
function matches(candidate, expKeys, plannedDep) {
	const rides = candidate.legs.filter(isRide);
	if (rides.length !== expKeys.length) return false;
	if (!rides.every((leg, i) => lineKey(leg) === expKeys[i])) return false;
	return Math.abs(t(rides[0].plannedDeparture) - t(plannedDep)) <= 60 * 1000;
}

const hhmm = (iso) => {
	const d = new Date(iso);
	return isNaN(d) ? '?' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
// Kurzbeschreibung einer gefundenen Verbindung fürs Protokoll
function describe(j) {
	const rides = j.legs.filter(isRide);
	const p = j.price ? `${j.price.amount}${j.price.partialFare ? ' Teilpreis' : ''}` : 'ohne Preis';
	return `${rides.map(lineKey).join('+')} ab ${rides[0] ? hhmm(rides[0].plannedDeparture) : '?'} ${p}`;
}

function priceOf(j) {
	if (!j.price || typeof j.price.amount !== 'number') return null;
	if (j.price.partialFare) return null; // Teilpreis deckt nicht die ganze Strecke ab
	return j.price.amount;
}

// Günstigster lückenloser Weg vom ersten bis zum letzten Knoten.
function cheapestCombination(n, edges) {
	const cost = Array(n).fill(Infinity);
	const from = Array(n).fill(-1);
	cost[0] = 0;
	for (let j = 1; j < n; j++) {
		for (let i = 0; i < j; i++) {
			const e = edges.get(`${i}-${j}`);
			if (e == null || cost[i] === Infinity) continue;
			const c = cost[i] + e.price;
			// Bei Gleichstand weniger Tickets bevorzugen
			if (c < cost[j] - 1e-9) { cost[j] = c; from[j] = i; }
		}
	}
	if (cost[n - 1] === Infinity) return null;
	const path = [];
	for (let j = n - 1; j > 0; j = from[j]) path.unshift([from[j], j]);
	return {total: Math.round(cost[n - 1] * 100) / 100, path};
}

// Reihenfolge der Abfragen: erst direkt aufeinanderfolgende Teilstücke, dann
// längere. So gibt es schon nach n-1 Antworten eine vollständige Kombination,
// auch wenn die DB danach blockt.
function orderPairs(n) {
	const pairs = [];
	for (let span = 1; span < n; span++) {
		for (let i = 0; i + span < n; i++) pairs.push([i, i + span]);
	}
	return pairs;
}

const BLOCK_CODES = [403, 429, 452];

async function findSplit(client, journey, opts = {}, onProgress = () => {}) {
	const {
		maxStops = 10,
		delayMs = 1200,
		queryOpts = {},
		shouldStop = () => false,
		onBlocked = async () => {}, // z. B. Browser-Sitzung für den nächsten Versuch neu laden
		cache = new Map(), // Ergebnisse je Teilstück; mit derselben Map lässt sich eine Suche fortsetzen
		maxConsecutiveErrors = 4,
		deutschlandTicket = false, // Nahverkehr kostenlos; zusätzlich queryOpts.deutschlandTicketDiscount setzen
	} = opts;

	const prep = prepare(journey, maxStops, queryOpts);
	const {all, nodes, keyOf, pairs} = prep;
	if (deutschlandTicket) fillDTicket(journey, prep, cache);
	const todo = pairs.filter(([i, j]) => !cache.has(keyOf(nodes[i], nodes[j])));
	onProgress({type: 'start', nodes: nodes.map((x) => x.stop.name), allStops: all.length,
		dticket: deutschlandTicket ? [...cache.values()].filter((c) => c.status === 'Deutschlandticket').length : 0,
		requests: todo.length, cached: pairs.length - todo.length, journeyPrice: journey.price || null});

	let consecutiveErrors = 0;
	let blocked = null;
	let done = 0;
	for (const [i, j] of todo) {
		if (shouldStop()) throw new Error('abgebrochen');
		const a = nodes[i];
		const b = nodes[j];
		const label = `${a.stop.name} → ${b.stop.name}`;
		if (a.departLeg === null || b.arriveLeg === null) {
			// Fußweg zwischen zwei Bahnhöfen ohne Zugfahrt
			const walk = j === i + 1 && a.arriveLeg !== null && b.departLeg !== null;
			cache.set(keyOf(a, b), {price: walk ? 0 : null, walk, status: walk ? 'Fußweg' : 'keine Zugfahrt'});
			done++;
			continue;
		}
		const exp = expectedTrains(journey, a, b);
		let result = null;
		for (let attempt = 0; attempt < 2 && result === null; attempt++) {
			try {
				const res = await client.journeys(a.stop.id, b.stop.id, {
					...queryOpts,
					departure: new Date(a.plannedDeparture),
					results: 5,
					stopovers: false,
				});
				const list = res.journeys || [];
				const hit = list.find((c) => matches(c, exp, a.plannedDeparture));
				result = {hit, found: list.slice(0, 3).map(describe)};
			} catch (err) {
				const code = err.response?.status;
				if (BLOCK_CODES.includes(code)) {
					// Kontingent erschöpft: nicht weiter fragen (macht es nur schlimmer), Teilergebnis liefern.
					blocked = code;
					break;
				}
				if (attempt === 1) result = {error: (err.message || String(err)).trim()};
				else await sleep(5000);
			}
		}
		if (blocked) {
			onProgress({type: 'blocked', label, code: blocked});
			await onBlocked();
			break;
		}
		done++;
		const price = result.hit ? priceOf(result.hit) : null;
		let status;
		if (result.error) status = 'Fehler: ' + result.error;
		else if (!result.hit) status = 'gleiche Züge nicht gefunden' + (result.found.length ? ` (erwartet ${exp.join('+')} ab ${hhmm(a.plannedDeparture)}, gefunden ${result.found.join('; ')})` : ' (keine Verbindungen)');
		else if (price === null) status = result.hit.price?.partialFare ? 'nur Teilpreis' : 'kein Preis angegeben';
		else status = 'ok';
		// Fehler nicht zwischenspeichern, damit sie beim Fortsetzen erneut versucht werden
		if (!result.error) cache.set(keyOf(a, b), {price, status});
		onProgress({type: 'pair', done, total: todo.length, label, price, status});
		consecutiveErrors = result.error ? consecutiveErrors + 1 : 0;
		if (consecutiveErrors >= maxConsecutiveErrors) break;
		await sleep(delayMs);
	}

	return summarizeSplit(journey, {maxStops, queryOpts, cache, blocked, deutschlandTicket});
}

// Gemeinsame Vorbereitung: Trennpunkte, Teilstücke, Schlüssel für den Zwischenspeicher.
function prepare(journey, maxStops, queryOpts) {
	const all = buildNodes(journey);
	const nodes = selectNodes(all, maxStops);
	const n = nodes.length;
	const optsKey = JSON.stringify(queryOpts);
	const keyOf = (a, b) => `${a.stop.id}|${b.stop.id}|${a.plannedDeparture}|${optsKey}`;
	// Preis der Gesamtstrecke ist aus der Verbindungssuche bekannt: nicht erneut fragen.
	const journeyPrice = priceOf(journey);
	const pairs = orderPairs(n).filter(([i, j]) => !(i === 0 && j === n - 1 && journeyPrice !== null));
	return {all, nodes, n, keyOf, journeyPrice, pairs};
}

/**
 * Ergebnis aus allen bekannten Preisen (automatisch abgefragt oder von Hand
 * eingetragen), ohne neue Abfragen. Für offene Teilstücke wird berechnet, unter
 * welchem Preis sie mit den bekannten Preisen die beste Kombination unterbieten würden.
 * Ein von Hand eingetragener Preis: cache.set(open[k].key, {price, status: 'von Hand'}).
 */
function summarizeSplit(journey, {maxStops = 10, queryOpts = {}, cache = new Map(), blocked = null, deutschlandTicket = false} = {}) {
	const prep = prepare(journey, maxStops, queryOpts);
	const {all, nodes, n, keyOf, journeyPrice, pairs} = prep;
	if (deutschlandTicket) fillDTicket(journey, prep, cache);
	const edges = new Map();
	if (journeyPrice !== null) edges.set(`0-${n - 1}`, {price: journeyPrice});
	for (const [i, j] of pairs) {
		const c = cache.get(keyOf(nodes[i], nodes[j]));
		if (c && c.price !== null && c.price !== undefined) edges.set(`${i}-${j}`, c);
	}

	const direct = journeyPrice ?? edges.get(`0-${n - 1}`)?.price ?? null;
	const best = cheapestCombination(n, edges);
	const bestTotal = best ? best.total : direct;

	// Günstigste bekannte Wege vom Start zu jedem Knoten und von jedem Knoten zum Ziel
	const distF = Array(n).fill(Infinity);
	const distB = Array(n).fill(Infinity);
	distF[0] = 0;
	for (let j = 1; j < n; j++) for (let i = 0; i < j; i++) {
		const e = edges.get(`${i}-${j}`);
		if (e && distF[i] + e.price < distF[j]) distF[j] = distF[i] + e.price;
	}
	distB[n - 1] = 0;
	for (let i = n - 2; i >= 0; i--) for (let j = i + 1; j < n; j++) {
		const e = edges.get(`${i}-${j}`);
		if (e && distB[j] + e.price < distB[i]) distB[i] = distB[j] + e.price;
	}

	const open = pairs.filter(([i, j]) => !cache.has(keyOf(nodes[i], nodes[j]))).map(([i, j]) => {
		const a = nodes[i];
		const b = nodes[j];
		const rest = distF[i] + distB[j];
		const threshold = (bestTotal != null && Number.isFinite(rest)) ? Math.round((bestTotal - rest) * 100) / 100 : null;
		return {
			key: keyOf(a, b),
			label: `${a.stop.name} → ${b.stop.name}`,
			from: a.stop, to: b.stop,
			departure: a.plannedDeparture, arrival: b.plannedArrival,
			trains: expectedTrains(journey, a, b),
			// lohnt nur, wenn der Preis darunter liegt; <= 0: nach bekannten Preisen nicht lohnend;
			// null: hängt von weiteren offenen Teilstücken ab
			threshold,
		};
	}).sort((x, y) => (y.threshold ?? -1e9) - (x.threshold ?? -1e9));

	const segments = best ? best.path.map(([i, j]) => {
		const e = edges.get(`${i}-${j}`);
		return {
			from: nodes[i].stop.name,
			to: nodes[j].stop.name,
			departure: nodes[i].plannedDeparture,
			arrival: nodes[j].plannedArrival,
			trains: e.walk ? ['Fußweg'] : expectedTrains(journey, nodes[i], nodes[j]),
			price: e.price,
			manual: e.status === 'von Hand',
			dticket: e.status === 'Deutschlandticket',
		};
	}) : [];
	return {
		direct,
		best: best ? best.total : null,
		saving: (best && direct != null) ? Math.round((direct - best.total) * 100) / 100 : null,
		segments,
		consideredStops: nodes.map((x) => x.stop.name),
		allStops: all.length,
		blocked,
		open, // noch nicht geprüfte Teilstücke, die vielversprechendsten zuerst
		complete: open.length === 0,
	};
}

export {buildNodes, selectNodes, expectedTrains, matches, cheapestCombination, findSplit, summarizeSplit, lineKey, orderPairs};
