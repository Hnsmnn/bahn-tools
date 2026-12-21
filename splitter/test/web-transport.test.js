// Prüft die Umleitung der db-vendo-client-Anfragen über einen Transport (ohne Netz).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from 'db-vendo-client';
import {profile as dbweb} from 'db-vendo-client/p/dbweb/index.js';
import {withWebTransport} from '../web-transport.js';

test('Ortssuche geht als GET an /web/api/ (gleiche Herkunft wie bahn.de)', async () => {
	const calls = [];
	const transport = async (path, init) => {
		calls.push({path, init});
		return {status: 200, contentType: 'application/json; charset=utf-8',
			text: JSON.stringify([{extId: '8002549', id: 'A=1@O=Hamburg Hbf@L=8002549@', name: 'Hamburg Hbf', type: 'ST', lat: 53.55, lon: 10.0}])};
	};
	const client = createClient(withWebTransport(dbweb, transport), 'test', {enrichStations: false});
	const res = await client.locations('Hamburg Hbf', {results: 1});
	assert.equal(calls.length, 1);
	assert.match(calls[0].path, /^\/web\/api\/reiseloesung\/orte\?/);
	assert.equal(calls[0].init.method, 'GET');
	assert.equal(calls[0].init.body, undefined);
	assert.equal(res[0].name, 'Hamburg Hbf');
});

test('Verbindungssuche geht als POST mit JSON-Body', async () => {
	const calls = [];
	const transport = async (path, init) => {
		calls.push({path, init});
		return {status: 200, contentType: 'application/json', text: JSON.stringify({verbindungen: []})};
	};
	const client = createClient(withWebTransport(dbweb, transport), 'test', {enrichStations: false});
	await client.journeys('8002549', '8000152', {departure: new Date('2027-01-10T09:00:00+01:00')});
	assert.equal(calls[0].path, '/web/api/angebote/fahrplan');
	assert.equal(calls[0].init.method, 'POST');
	assert.ok(JSON.parse(calls[0].init.body).abfahrtsHalt);
});

test('Ablehnung (403) wird als Fehler mit Status gemeldet', async () => {
	const client = createClient(withWebTransport(dbweb, async () => ({status: 403, contentType: 'text/html', text: 'denied'})), 'test', {enrichStations: false});
	await assert.rejects(client.locations('X'), (err) => err.response.status === 403);
});
