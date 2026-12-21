// PDF-Ticket einlesen: Text mit pdf.js holen, dann Felder per Muster erkennen.
// Die Muster sind eine Schätzung des DB-Ticketlayouts und nicht an echten
// Tickets geprüft. Erkannte Werte landen nur als Vorschlag im Formular.

export async function extractText(file) {
	const pdfjs = await import('./vendor/pdf.min.mjs');
	pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
	const doc = await pdfjs.getDocument({data: await file.arrayBuffer()}).promise;
	const lines = [];
	for (let p = 1; p <= doc.numPages; p++) {
		const content = await (await doc.getPage(p)).getTextContent();
		// Textstücke nach Zeilen (y-Position) gruppieren
		const rows = new Map();
		for (const it of content.items) {
			if (!it.str || !it.str.trim()) continue;
			const y = Math.round(it.transform[5]);
			if (!rows.has(y)) rows.set(y, []);
			rows.get(y).push({x: it.transform[4], s: it.str});
		}
		[...rows.entries()].sort((a, b) => b[0] - a[0])
			.forEach(([, parts]) => lines.push(parts.sort((a, b) => a.x - b.x).map((q) => q.s).join(' ').replace(/\s+/g, ' ').trim()));
	}
	return lines.join('\n');
}

const toIso = (d, m, y) => {
	if (y.length === 2) y = '20' + y;
	return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};

export function parseTicketText(text) {
	const out = {};
	const flat = text.replace(/\s+/g, ' ');

	const order = flat.match(/Auftrags(?:nummer|-Nr\.?|nr\.?)\s*:?\s*([A-Z0-9]{6,12})\b/i);
	if (order) out.orderNo = order[1].toUpperCase();

	// Reisedatum: zuerst eindeutige Formulierungen, sonst erstes Datum, das kein Buchungsdatum ist.
	const datePatterns = [
		/(?:Hinfahrt|Fahrtantritt|Reisedatum|Fahrt)\s*(?:am|:)?\s*(?:[A-Za-z]{2}\.?,?\s*)?(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i,
		/G(?:ü|ue)ltig(?:keit)?\s*:?\s*(?:ab|am)\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i,
	];
	for (const re of datePatterns) {
		const m = flat.match(re);
		if (m) { out.travelDate = toIso(m[1], m[2], m[3]); break; }
	}
	if (!out.travelDate) {
		const all = [...flat.matchAll(/(\S+\s+\S+\s+)?(\d{1,2})\.(\d{1,2})\.(\d{4})/g)];
		const m = all.find((x) => !/Buchung|gebucht|Rechnung|Druck/i.test(x[1] || ''));
		if (m) out.travelDate = toIso(m[2], m[3], m[4]);
	}

	// Strecke: "Hamburg Hbf → München Hbf", "... - ..." oder Von/Nach-Felder
	const route = text.match(/^(?:Hinfahrt:?\s*)?([A-ZÄÖÜ][^\n→>]{2,40}?)\s*(?:→|->|➔|»|–| - )\s*([A-ZÄÖÜ][^\n]{2,40}?)(?:,|\s+\d|\s*$)/m);
	if (route) {
		out.from = route[1].trim();
		out.to = route[2].trim();
	} else {
		const von = flat.match(/\bVon:?\s+(.+?)\s+Nach:?\s+(.+?)(?=\s+(?:Via|über|Klasse|\d|Hinfahrt|Gültig)|$)/i);
		if (von) { out.from = von[1].trim(); out.to = von[2].trim(); }
	}

	if (/Super\s*Sparpreis/i.test(flat)) out.ticketType = 'Super Sparpreis';
	else if (/Sparpreis/i.test(flat)) out.ticketType = 'Sparpreis';
	else if (/Flexpreis/i.test(flat)) out.ticketType = 'Flexpreis';

	if (/1\.\s*Klasse|Klasse\s*:?\s*1\b/i.test(flat)) out.klasse = '1';
	else if (/2\.\s*Klasse|Klasse\s*:?\s*2\b/i.test(flat)) out.klasse = '2';

	const price = flat.match(/(?:Summe|Gesamtpreis|Gesamt|Preis)\s*:?\s*(\d{1,4}(?:[.,]\d{2}))\s*(?:€|EUR)/i)
		|| flat.match(/(\d{1,4},\d{2})\s*€/);
	if (price) out.price = price[1].replace(',', '.');

	return out;
}
