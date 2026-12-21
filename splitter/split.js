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

async function findSplit(client, journey, opts = {}, onProgress = () => {}) {
	const {
		maxStops = 10,
		delayMs = 1200, // inoffizielle API: ca. 60 Anfragen/Minute
		queryOpts = {},
		shouldStop = () => false,
		onBlocked = async () => {}, // z. B. Browser-Sitzung neu laden
		blockedPauseMs = 30000,
		maxConsecutiveErrors = 4,
	} = opts;

	const all = buildNodes(journey);
	const nodes = selectNodes(all, maxStops);
	const n = nodes.length;
	const pairs = [];
	for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([i, j]);
	onProgress({type: 'start', nodes: nodes.map((x) => x.stop.name), allStops: all.length, requests: pairs.length,
		journeyPrice: journey.price || null});
	let consecutiveErrors = 0;

	const edges = new Map();
	let done = 0;
	for (const [i, j] of pairs) {
		if (shouldStop()) throw new Error('abgebrochen');
		const a = nodes[i];
		const b = nodes[j];
		const label = `${a.stop.name} → ${b.stop.name}`;
		if (a.departLeg === null || b.arriveLeg === null) {
			// Fußweg zwischen zwei Bahnhöfen ohne Zugfahrt
			if (j === i + 1 && a.arriveLeg !== null && b.departLeg !== null) {
				edges.set(`${i}-${j}`, {price: 0, walk: true});
			}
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
				const blocked = [403, 429, 452].includes(code);
				if (attempt === 1) {
					result = {error: (code ? `HTTP ${code}` : '') + (err.message && !String(err.message).startsWith('HTTP') ? ' ' + err.message : '')};
				} else if (blocked) {
					onProgress({type: 'pause', label, seconds: Math.round(blockedPauseMs / 1000), code});
					await onBlocked();
					await sleep(blockedPauseMs);
				} else {
					await sleep(5000);
				}
			}
		}
		done++;
		const price = result.hit ? priceOf(result.hit) : null;
		if (price !== null) {
			edges.set(`${i}-${j}`, {price, journey: result.hit});
		}
		let status;
		if (result.error) status = 'Fehler: ' + result.error.trim();
		else if (!result.hit) status = 'gleiche Züge nicht gefunden' + (result.found.length ? ` (erwartet ${exp.join('+')} ab ${hhmm(a.plannedDeparture)}, gefunden ${result.found.join('; ')})` : ' (keine Verbindungen)');
		else if (price === null) status = result.hit.price?.partialFare ? 'nur Teilpreis' : 'kein Preis angegeben';
		else status = 'ok';
		onProgress({type: 'pair', done, total: pairs.length, label, price, status});
		consecutiveErrors = result.error ? consecutiveErrors + 1 : 0;
		if (consecutiveErrors >= maxConsecutiveErrors) {
			throw new Error(`Die DB lehnt gerade alle Anfragen ab (${maxConsecutiveErrors}x hintereinander: ${result.error.trim()}). Bitte später erneut versuchen, am besten mit weniger Trennpunkten.`);
		}
		await sleep(delayMs);
	}

	const direct = edges.get(`0-${n - 1}`)?.price ?? priceOf(journey);
	const best = cheapestCombination(n, edges);
	const segments = best ? best.path.map(([i, j]) => {
		const e = edges.get(`${i}-${j}`);
		return {
			from: nodes[i].stop.name,
			to: nodes[j].stop.name,
			departure: nodes[i].plannedDeparture,
			arrival: nodes[j].plannedArrival,
			trains: e.walk ? ['Fußweg'] : expectedTrains(journey, nodes[i], nodes[j]),
			price: e.price,
		};
	}) : [];
	return {
		direct,
		best: best ? best.total : null,
		saving: (best && direct != null) ? Math.round((direct - best.total) * 100) / 100 : null,
		segments,
		consideredStops: nodes.map((x) => x.stop.name),
		allStops: all.length,
	};
}

export {buildNodes, selectNodes, expectedTrains, matches, cheapestCombination, findSplit, lineKey};
