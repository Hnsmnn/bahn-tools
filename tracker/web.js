// Start der Web-App (GitHub Pages): Plattform-Funktionen für den Browser.
import {initTracker} from './app.js';

const C = window.TicketCore;
const canNotify = 'Notification' in window && 'serviceWorker' in navigator;

function download(content, name, type) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([content], {type}));
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function setupBackground() {
	const reg = await navigator.serviceWorker.ready;
	try {
		if ('periodicSync' in reg) {
			const status = await navigator.permissions.query({name: 'periodic-background-sync'});
			if (status.state === 'granted') await reg.periodicSync.register('check-tickets', {minInterval: 12 * 60 * 60 * 1000});
		}
	} catch (err) { console.warn('Periodic Sync nicht verfügbar', err); }
	await C.notifyDue(reg);
}

const platform = {
	download,
	openPdf: (blob) => window.open(URL.createObjectURL(blob), '_blank'),
	async notifyStatus() {
		if (!canNotify) return {button: false, text: 'Dieser Browser kann keine Mitteilungen. Nutze den Kalender-Export: der Kalender des Handys meldet sich dann zuverlässig.'};
		if (Notification.permission === 'granted') return {button: false, text: 'Mitteilungen sind an. Sie kommen beim Öffnen der App und, wo der Browser es erlaubt, auch im Hintergrund. Zuverlässig auch bei geschlossener App: Kalender-Export.'};
		return {button: true, text: 'Erinnerung nach 6 Monaten und 14 Tage vor Ablauf. Am zuverlässigsten über den Kalender-Export; zusätzlich kann die App selbst Mitteilungen zeigen.'};
	},
	async requestNotify() {
		if (await Notification.requestPermission() === 'granted') await setupBackground();
	},
	async onChange() {
		if (canNotify && Notification.permission === 'granted') await C.notifyDue(await navigator.serviceWorker.ready);
	},
};

if ('serviceWorker' in navigator) {
	navigator.serviceWorker.register('sw.js').then(async () => {
		if (canNotify && Notification.permission === 'granted') await setupBackground();
	}).catch((err) => console.warn('Service Worker nicht registriert', err));
}
initTracker(C, platform);
