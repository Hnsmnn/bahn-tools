// Brücke zum nativen Modul BahnWebPlugin (unsichtbarer Browser mit bahn.de).
import {Capacitor, registerPlugin} from '@capacitor/core';

const BahnWeb = registerPlugin('BahnWeb');
export const webAvailable = Capacitor.isNativePlatform();

let opening = null;
function ensureOpen() {
	opening ||= BahnWeb.open().catch((err) => { opening = null; throw err; });
	return opening;
}

// Nach einer Ablehnung bahn.de neu laden (neue Sitzung, neue Cookies).
export async function resetWeb() {
	opening = null;
	if (webAvailable) await BahnWeb.reset();
}

const uuid = () => crypto.randomUUID();

export async function webTransport(path, init) {
	await ensureOpen();
	const headers = {};
	for (const [k, v] of Object.entries(init.headers || {})) {
		if (init.method === 'GET' && k.toLowerCase() === 'content-type') continue;
		headers[k] = String(v);
	}
	// Die bahn.de-Seite schickt bei jeder Anfrage eine Vorgangs-ID mit.
	headers['x-correlation-id'] = `${uuid()}_${uuid()}`;
	return BahnWeb.request({path, method: init.method, headers, body: init.body ?? null});
}
