// Lokaler Server für den Split-Ticket-Finder.
// Start: npm start  ->  http://localhost:3000
// Der Browser kann die DB-Schnittstelle nicht direkt abfragen (kein CORS),
// deshalb läuft die Abfrage über diesen kleinen Server auf deinem Rechner.

import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createClient} from 'db-vendo-client';
import {data as loyaltyCards} from 'db-vendo-client/format/loyalty-cards.js';
import {findSplit} from './split.js';

const PORT = Number(process.env.PORT || 3000);
const PROFILE = process.env.DB_PROFILE || 'dbnav'; // dbnav | dbweb | db
const USER_AGENT = process.env.USER_AGENT || 'private-split-ticket-finder';

const {profile} = await import(`db-vendo-client/p/${PROFILE}/index.js`);
const client = createClient(profile, USER_AGENT);

const journeyCache = new Map(); // id -> {journey, queryOpts}

function queryOptsFrom(params) {
	const opts = {firstClass: params.get('klasse') === '1'};
	const bc = params.get('bahncard');
	if (bc === '25' || bc === '50') {
		opts.loyaltyCard = {type: loyaltyCards.BAHNCARD, discount: Number(bc), class: opts.firstClass ? 1 : 2};
	}
	const age = Number(params.get('alter'));
	if (age > 0) opts.age = age;
	return opts;
}

function summarize(j, id) {
	const rides = j.legs.filter((l) => !l.walking && l.line);
	return {
		id,
		departure: j.legs[0].plannedDeparture,
		arrival: j.legs[j.legs.length - 1].plannedArrival,
		from: j.legs[0].origin?.name,
		to: j.legs[j.legs.length - 1].destination?.name,
		trains: rides.map((l) => l.line.name),
		transfers: Math.max(rides.length - 1, 0),
		price: j.price?.amount ?? null,
		partialFare: Boolean(j.price?.partialFare),
		stops: rides.reduce((s, l) => s + (l.stopovers?.length || 2), 0),
	};
}

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
	res.writeHead(code, {'content-type': type});
	res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};

const server = http.createServer(async (req, res) => {
	const url = new URL(req.url, `http://${req.headers.host}`);
	const p = url.searchParams;
	try {
		if (url.pathname === '/' || url.pathname === '/index.html') {
			return send(res, 200, await readFile(new URL('./public/index.html', import.meta.url)), 'text/html; charset=utf-8');
		}
		if (url.pathname === '/api/locations') {
			const q = p.get('q') || '';
			if (q.length < 2) return send(res, 200, []);
			const list = await client.locations(q, {results: 8, stops: true, addresses: false, poi: false});
			return send(res, 200, list.filter((l) => l.id).map((l) => ({id: l.id, name: l.name})));
		}
		if (url.pathname === '/api/journeys') {
			const queryOpts = queryOptsFrom(p);
			const r = await client.journeys(p.get('from'), p.get('to'), {
				...queryOpts,
				departure: new Date(p.get('when')),
				stopovers: true,
				results: 6,
			});
			const out = (r.journeys || []).map((j) => {
				const id = randomUUID();
				journeyCache.set(id, {journey: j, queryOpts});
				return summarize(j, id);
			});
			return send(res, 200, out);
		}
		if (url.pathname === '/api/split') {
			const entry = journeyCache.get(p.get('id'));
			if (!entry) return send(res, 404, {error: 'Verbindung nicht mehr im Speicher, bitte neu suchen.'});
			res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive'});
			const emit = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
			let aborted = false;
			req.on('close', () => { aborted = true; });
			const result = await findSplit(client, entry.journey, {
				maxStops: Math.min(Math.max(Number(p.get('maxStops')) || 10, 2), 20),
				queryOpts: entry.queryOpts,
				shouldStop: () => aborted,
			}, (ev) => { if (!aborted) emit(ev); });
			if (!aborted) { emit({type: 'result', ...result}); res.end(); }
			return;
		}
		send(res, 404, {error: 'not found'});
	} catch (err) {
		console.error(err);
		if (!res.headersSent) send(res, 502, {error: err.message || String(err)});
		else res.end();
	}
});

server.listen(PORT, () => {
	console.log(`Split-Ticket-Finder läuft: http://localhost:${PORT}  (Profil: ${PROFILE})`);
});
