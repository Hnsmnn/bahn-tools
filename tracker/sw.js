// Service Worker: Offline-Betrieb und Erinnerungen im Hintergrund (soweit der Browser es erlaubt).
importScripts('core.js');

const CACHE = 'bahn-tickets-v1';
const FILES = ['./', 'index.html', 'app.js', 'core.js', 'pdf-parse.js', 'manifest.webmanifest',
	'icon.svg', 'icon-192.png', 'icon-512.png', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs'];

self.addEventListener('install', (e) => {
	e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
	e.waitUntil(caches.keys()
		.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
		.then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
	if (e.request.method !== 'GET') return;
	e.respondWith(caches.match(e.request, {ignoreSearch: true}).then((hit) => hit || fetch(e.request)));
});

// Periodic Background Sync: nur Chrome/Edge auf Android/Desktop bei installierter App.
// Der Browser entscheidet selbst, wie oft er das ausführt (meist höchstens 1x täglich).
self.addEventListener('periodicsync', (e) => {
	if (e.tag === 'check-tickets') e.waitUntil(TicketCore.notifyDue(self.registration));
});

self.addEventListener('notificationclick', (e) => {
	e.notification.close();
	e.waitUntil(self.clients.matchAll({type: 'window'}).then((list) => {
		const open = list.find((c) => 'focus' in c);
		return open ? open.focus() : self.clients.openWindow('./');
	}));
});
