// Test der Split-Logik mit künstlichen Daten (keine echten DB-Preise).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findSplit, summarizeSplit, buildNodes, selectNodes, cheapestCombination, orderPairs} from '../split.js';

const T = (h, m = 0) => new Date(Date.UTC(2027, 0, 10, h, m)).toISOString();
const st = (id, name, arr, dep) => ({stop: {id, name}, plannedArrival: arr, plannedDeparture: dep});

// A -ICE1-> B -ICE1-> C (Umstieg) -IC2-> D
const journey = {
	price: {amount: 100},
	legs: [
		{line: {name: 'ICE 1', product: 'nationalExpress'}, origin: {id: 'A'}, destination: {id: 'C'},
			plannedDeparture: T(8), plannedArrival: T(10),
			stopovers: [st('A', 'A', null, T(8)), st('B', 'B', T(9), T(9, 2)), st('C', 'C', T(10), null)]},
		{line: {name: 'IC 2', product: 'national'}, origin: {id: 'C'}, destination: {id: 'D'},
			plannedDeparture: T(10, 15), plannedArrival: T(11),
			stopovers: [st('C', 'C', null, T(10, 15)), st('D', 'D', T(11), null)]},
	],
};

// Künstliche Preise je Teilstrecke
const prices = {'A-B': 20, 'A-C': 70, 'A-D': 100, 'B-C': 25, 'B-D': 60, 'C-D': 30};

const mockClient = {
	async journeys(from, to, opt) {
		// Züge zwischen from und to bestimmen
		const order = ['A', 'B', 'C', 'D'];
		const rides = [];
		if (order.indexOf(from) < 2) rides.push({line: {name: 'ICE 1'}, plannedDeparture: opt.departure.toISOString()});
		if (order.indexOf(to) === 3) rides.push({line: {name: 'IC 2'}, plannedDeparture: order.indexOf(from) === 2 ? opt.departure.toISOString() : T(10, 15)});
		return {journeys: [{legs: rides, price: {amount: prices[`${from}-${to}`]}}]};
	},
};

test('Knoten: Umstieg am selben Bahnhof wird zusammengefasst', () => {
	const nodes = buildNodes(journey);
	assert.deepEqual(nodes.map((n) => n.stop.id), ['A', 'B', 'C', 'D']);
	assert.equal(nodes[2].transfer, true);
	assert.equal(nodes[2].plannedDeparture, T(10, 15));
});

test('Auswahl behält Start, Ziel und Umstieg', () => {
	const sel = selectNodes(buildNodes(journey), 3);
	assert.deepEqual(sel.map((n) => n.stop.id), ['A', 'C', 'D']);
});

test('Günstigste Kombination', () => {
	const edges = new Map(Object.entries({'0-1': {price: 5}, '1-2': {price: 5}, '0-2': {price: 12}}));
	assert.deepEqual(cheapestCombination(3, edges), {total: 10, path: [[0, 1], [1, 2]]});
});

test('findSplit findet A-B + B-C + C-D = 75 statt 100', async () => {
	const r = await findSplit(mockClient, journey, {delayMs: 0});
	assert.equal(r.direct, 100);
	assert.equal(r.best, 75); // A-B 20 + B-C 25 + C-D 30
	assert.equal(r.saving, 25);
	assert.deepEqual(r.segments.map((s) => `${s.from}-${s.to}`), ['A-B', 'B-C', 'C-D']);
	assert.deepEqual(r.segments[2].trains, ['IC 2']);
});

test('Reihenfolge: erst Nachbarstücke, dann längere', () => {
	assert.deepEqual(orderPairs(4), [[0, 1], [1, 2], [2, 3], [0, 2], [1, 3], [0, 3]]);
});

test('Bei Ablehnung: sofort aufhören, Teilergebnis liefern, später fortsetzen', async () => {
	let calls = 0;
	let resets = 0;
	const blockAfterThree = {
		async journeys(from, to, opt) {
			calls++;
			if (calls > 3) { const e = new Error('HTTP 403'); e.response = {status: 403}; throw e; }
			return mockClient.journeys(from, to, opt);
		},
	};
	const cache = new Map();
	const first = await findSplit(blockAfterThree, journey, {delayMs: 0, cache, onBlocked: async () => { resets++; }});
	assert.equal(first.blocked, 403);
	assert.equal(resets, 1);
	assert.equal(calls, 4); // 3 Antworten + 1 Ablehnung, danach keine weiteren Anfragen
	assert.equal(first.best, 75); // A-B, B-C, C-D kamen zuerst
	assert.deepEqual(first.open.map((o) => o.label).sort(), ['A → C', 'B → D']); // A → D ist aus der Verbindungssuche bekannt

	let calls2 = 0;
	const counting = {async journeys(...args) { calls2++; return mockClient.journeys(...args); }};
	const second = await findSplit(counting, journey, {delayMs: 0, cache});
	assert.equal(calls2, 2); // nur die offenen Teilstücke
	assert.equal(second.complete, true);
	assert.equal(second.best, 75);
});

test('Schwellenpreis für offene Teilstücke und Preis von Hand', async () => {
	// Nur A-B (20), B-C (25), C-D (30) bekannt; Gesamt 100, beste Kombination 75.
	let calls = 0;
	const blockLater = {async journeys(...a) { calls++; if (calls > 3) { const e = new Error('HTTP 403'); e.response = {status: 403}; throw e; } return mockClient.journeys(...a); }};
	const cache = new Map();
	const r = await findSplit(blockLater, journey, {delayMs: 0, cache});
	const ac = r.open.find((o) => o.label === 'A → C');
	const bd = r.open.find((o) => o.label === 'B → D');
	assert.equal(ac.threshold, 45); // 75 - (0 + 30)
	assert.equal(bd.threshold, 55); // 75 - (20 + 0)
	assert.equal(r.open[0].label, 'B → D'); // höchster Schwellenpreis zuerst
	cache.set(bd.key, {price: 40, status: 'von Hand'});
	const r2 = summarizeSplit(journey, {cache});
	assert.equal(r2.best, 60); // A-B 20 + B-D 40
	assert.equal(r2.segments[1].manual, true);
	assert.deepEqual(r2.open.map((o) => o.label), ['A → C']);
});

test('Deutschlandticket: reine Nahverkehrs-Teilstücke kosten 0 € ohne Abfrage', async () => {
	// Wie oben, aber C → D mit einem RE statt IC
	const j2 = structuredClone(journey);
	j2.legs[1].line = {name: 'IC 2', product: 'regional'};
	const asked = [];
	const client = {async journeys(from, to, opt) { asked.push(`${from}-${to}`); return mockClient.journeys(from, to, opt); }};
	const r = await findSplit(client, j2, {delayMs: 0, deutschlandTicket: true});
	assert.ok(!asked.includes('C-D'));
	assert.equal(r.best, 45); // A-B 20 + B-C 25 + C-D 0
	assert.equal(r.segments[2].dticket, true);
	// Ohne Deutschlandticket wird C-D normal abgefragt
	asked.length = 0;
	await findSplit(client, j2, {delayMs: 0});
	assert.ok(asked.includes('C-D'));
});
