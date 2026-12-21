import '../../tracker/core.js'; // setzt globalThis.TicketCore (gemeinsam mit der Web-App)
import {initTracker} from '../../tracker/app.js';
import {createNativePlatform} from './native.js';
import {initSplitter} from './splitter-ui.js';

const C = globalThis.TicketCore;
const tracker = initTracker(C, createNativePlatform(C));
initSplitter();

// Untere Navigation
document.querySelectorAll('nav.bottom button').forEach((b) => b.addEventListener('click', () => {
	document.querySelectorAll('nav.bottom button').forEach((x) => x.toggleAttribute('aria-current', x === b));
	document.querySelectorAll('nav.bottom button[aria-current]').forEach((x) => x.setAttribute('aria-current', 'page'));
	document.querySelector('#view-tickets').hidden = b.dataset.view !== 'tickets';
	document.querySelector('#view-split').hidden = b.dataset.view !== 'split';
	window.scrollTo(0, 0);
}));

// Beim Zurückkehren in die App Tage neu zählen und Erinnerungen abgleichen
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible') tracker.refresh();
});
