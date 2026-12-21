// Leitet die Anfragen von db-vendo-client (Profil "dbweb") über eine geöffnete
// bahn.de-Seite: Die Anfrage geht dann vom Browser selbst aus (gleiche Herkunft,
// echte Browser-Verbindung, Cookies der Seite), wie bei einer Suche auf bahn.de.
//
// transport(path, {method, headers, body}) muss {status, contentType, text}
// liefern; `path` beginnt mit /web/api/... und wird relativ zu https://www.bahn.de ausgeführt.
// In der Android-App: native WebView (app/src/bahnweb.js), im Test: Playwright.
import {stringify} from 'qs';
import {checkIfResponseIsOk} from 'db-vendo-client/lib/request.js';
import {HafasError} from 'db-vendo-client/lib/errors.js';

const API_BASE = /^https:\/\/(?:int|www)\.bahn\.de(?=\/web\/api\/)/;

export function withWebTransport(profile, transport) {
	const request = async (ctx, userAgent, reqData) => {
		const {profile: p, opt} = ctx; // ctx.profile enthält die Standardfunktionen
		const endpoint = reqData.endpoint;
		delete reqData.endpoint;
		const rawReqBody = p.transformReqBody(ctx, reqData.body);
		const reqOptions = p.transformReq(ctx, {
			method: reqData.method,
			body: JSON.stringify(rawReqBody),
			headers: {
				'Content-Type': 'application/json',
				'Accept': 'application/json',
				'Accept-Language': opt.language || 'de',
				...reqData.headers,
			},
			query: reqData.query,
		});

		let path = (endpoint + (reqData.path || '')).replace(API_BASE, '');
		if (reqOptions.query) {
			path += '?' + stringify(reqOptions.query, {arrayFormat: 'brackets', encodeValuesOnly: true});
		}
		const method = (reqOptions.method || 'GET').toUpperCase();
		const res = await transport(path, {
			method,
			headers: reqOptions.headers,
			body: method === 'GET' ? undefined : reqOptions.body,
		});
		if (res.status < 200 || res.status >= 300) {
			const err = new Error(`HTTP ${res.status}`);
			err.response = {status: res.status};
			err.url = path;
			throw err;
		}
		if (res.contentType && !res.contentType.includes('application/json')) {
			throw new HafasError('invalid/unsupported response content-type: ' + res.contentType, null, {url: path});
		}
		const body = JSON.parse(res.text);
		checkIfResponseIsOk({body, errProps: {url: path}});
		return {res: body, common: {}};
	};
	return {...profile, request, defaultLanguage: 'de'};
}
