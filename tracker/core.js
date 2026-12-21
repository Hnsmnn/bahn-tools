// Gemeinsame Logik für Seite und Service Worker (klassisches Script, kein Modul).
// Regel laut bahn.de (FAQ "Zugbindung aufgehoben"): Die Fahrt kann bis zu
// einem Jahr nach dem ursprünglichen Reisedatum nachgeholt werden.
(function (g) {
	const DB_NAME = 'bahn-tickets';
	const STORE = 'tickets';
	const REMIND_AFTER_MONTHS = 6;
	const REMIND_DAYS_BEFORE_EXPIRY = 14;

	function openDb() {
		return new Promise((resolve, reject) => {
			const req = indexedDB.open(DB_NAME, 1);
			req.onupgradeneeded = () => req.result.createObjectStore(STORE, {keyPath: 'id'});
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
		});
	}
	async function tx(mode, fn) {
		const db = await openDb();
		return new Promise((resolve, reject) => {
			const t = db.transaction(STORE, mode);
			const store = t.objectStore(STORE);
			let result;
			Promise.resolve(fn(store)).then((r) => { result = r; });
			t.oncomplete = () => resolve(result);
			t.onerror = () => reject(t.error);
		});
	}
	const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
	const getAll = () => tx('readonly', (s) => reqP(s.getAll()));
	const put = (ticket) => tx('readwrite', (s) => { s.put(ticket); });
	const remove = (id) => tx('readwrite', (s) => { s.delete(id); });

	// Datum "YYYY-MM-DD" -> lokales Date (Mitternacht)
	function parseDay(str) {
		const [y, m, d] = str.split('-').map(Number);
		return new Date(y, m - 1, d);
	}
	function fmtDay(date) {
		const p = (n) => String(n).padStart(2, '0');
		return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
	}
	// Monate addieren, Tag am Monatsende begrenzen (31.08. + 6 Monate = 28./29.02.)
	function addMonths(date, months) {
		const d = new Date(date.getFullYear(), date.getMonth() + months, 1);
		const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
		d.setDate(Math.min(date.getDate(), last));
		return d;
	}
	function addDays(date, days) {
		const d = new Date(date);
		d.setDate(d.getDate() + days);
		return d;
	}
	function dates(ticket) {
		const travel = parseDay(ticket.travelDate);
		const expiry = addMonths(travel, 12);
		return {
			travel,
			expiry,
			halfYear: addMonths(travel, REMIND_AFTER_MONTHS),
			soon: addDays(expiry, -REMIND_DAYS_BEFORE_EXPIRY),
		};
	}
	function daysLeft(ticket, today = new Date()) {
		const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
		return Math.round((dates(ticket).expiry - t0) / 86400000);
	}

	// Welche Erinnerungen sind fällig und noch nicht gezeigt?
	function dueReminders(tickets, today = new Date()) {
		const out = [];
		for (const t of tickets) {
			if (t.status !== 'offen') continue;
			const d = dates(t);
			const left = daysLeft(t, today);
			const n = t.notified || {};
			const route = `${t.from} → ${t.to}`;
			if (left < 0) continue;
			if (today >= d.soon && !n.soon) {
				out.push({ticket: t, kind: 'soon', title: `Ticket läuft in ${left} Tagen ab`, body: `${route}: noch bis ${d.expiry.toLocaleDateString('de-DE')} nutzbar.`});
			} else if (today >= d.halfYear && !n.half) {
				out.push({ticket: t, kind: 'half', title: 'Offenes Bahnticket seit einem halben Jahr', body: `${route}: noch ${left} Tage nutzbar (bis ${d.expiry.toLocaleDateString('de-DE')}).`});
			}
		}
		return out;
	}

	// Zeigt fällige Erinnerungen als Systemmeldung und merkt sie sich.
	async function notifyDue(registration) {
		const tickets = await getAll();
		const due = dueReminders(tickets);
		for (const r of due) {
			await registration.showNotification(r.title, {
				body: r.body,
				tag: `ticket-${r.ticket.id}-${r.kind}`,
				icon: 'icon-192.png',
				badge: 'icon-192.png',
				data: {id: r.ticket.id},
			});
			r.ticket.notified = {...(r.ticket.notified || {}), [r.kind]: true};
			if (r.kind === 'soon') r.ticket.notified.half = true;
			await put(r.ticket);
		}
		return due.length;
	}

	g.TicketCore = {getAll, put, remove, dates, daysLeft, dueReminders, notifyDue, parseDay, fmtDay, addMonths, REMIND_AFTER_MONTHS, REMIND_DAYS_BEFORE_EXPIRY};
})(typeof self !== 'undefined' ? self : globalThis);
