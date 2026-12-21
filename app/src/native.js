// Plattform-Funktionen der Android-App für den gemeinsamen Tracker-Code.
import {Capacitor} from '@capacitor/core';
import {LocalNotifications} from '@capacitor/local-notifications';
import {Filesystem, Directory, Encoding} from '@capacitor/filesystem';
import {Share} from '@capacitor/share';
import {showPdf} from './viewer.js';

const native = Capacitor.isNativePlatform();
const REMIND_HOUR = 9;

// Stabile Zahl als Benachrichtigungs-ID (Android braucht int32)
function notificationId(ticketId, kind) {
	let h = 0;
	for (const ch of `${ticketId}:${kind}`) h = (Math.imul(31, h) + ch.charCodeAt(0)) | 0;
	return Math.abs(h) % 2000000000 + 1;
}

async function granted() {
	try { return (await LocalNotifications.checkPermissions()).display === 'granted'; } catch { return false; }
}

export function createNativePlatform(C) {
	let planned = 0;

	return {
		async download(content, name, type) {
			if (!native) {
				const a = document.createElement('a');
				a.href = URL.createObjectURL(new Blob([content], {type}));
				a.download = name;
				a.click();
				return;
			}
			// Datei in den Cache schreiben und über das Android-Teilen-Menü weitergeben
			// (z. B. an Google Drive, Dateien-App, E-Mail oder Kalender).
			const {uri} = await Filesystem.writeFile({path: name, data: content, directory: Directory.Cache, encoding: Encoding.UTF8});
			await Share.share({title: name, files: [uri], dialogTitle: 'Speichern oder teilen'});
		},

		openPdf: (blob) => showPdf(blob),

		async notifyStatus() {
			if (await granted()) {
				return {button: false, text: `Erinnerungen sind an: ${planned} Meldung(en) eingeplant, nach 6 Monaten und 14 Tage vor Ablauf, jeweils um ${REMIND_HOUR}:00 Uhr. Sie kommen auch bei geschlossener App.`};
			}
			return {button: true, text: 'Erinnerung nach 6 Monaten und 14 Tage vor Ablauf. Dafür braucht die App die Erlaubnis für Mitteilungen.'};
		},

		async requestNotify() {
			await LocalNotifications.requestPermissions();
		},

		// Alle Erinnerungen neu einplanen (einfach und robust: alte löschen, neue anlegen).
		async onChange(all) {
			if (!(await granted())) { planned = 0; return; }
			const pending = await LocalNotifications.getPending();
			if (pending.notifications.length) {
				await LocalNotifications.cancel({notifications: pending.notifications.map((n) => ({id: n.id}))});
			}
			const now = new Date();
			const list = [];
			for (const t of all) {
				if (t.status !== 'offen') continue;
				const d = C.dates(t);
				const route = `${t.from} → ${t.to}`;
				const until = d.expiry.toLocaleDateString('de-DE');
				const at = (day) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), REMIND_HOUR, 0, 0);
				const items = [
					{kind: 'half', when: at(d.halfYear), title: 'Offenes Bahnticket seit einem halben Jahr', body: `${route}: noch nutzbar bis ${until}.`},
					{kind: 'soon', when: at(d.soon), title: `Bahnticket läuft in ${C.REMIND_DAYS_BEFORE_EXPIRY} Tagen ab`, body: `${route}: nur noch bis ${until} nutzbar.`},
				];
				for (const it of items) {
					if (it.when <= now) continue;
					list.push({id: notificationId(t.id, it.kind), title: it.title, body: it.body,
						schedule: {at: it.when, allowWhileIdle: true}, extra: {ticketId: t.id}});
				}
			}
			if (list.length) await LocalNotifications.schedule({notifications: list});
			planned = list.length;

			// Erinnerungen, deren Termin schon vorbei ist (z. B. Ticket nachträglich eingetragen),
			// einmalig sofort zeigen.
			await C.notifyDue({
				showNotification: (title, opt) => LocalNotifications.schedule({notifications: [{
					id: notificationId(opt.data.id, 'now-' + title), title, body: opt.body,
					schedule: {at: new Date(Date.now() + 1500), allowWhileIdle: true},
				}]}),
			});
		},
	};
}
