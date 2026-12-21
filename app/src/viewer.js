// Einfache PDF-Anzeige in der App (Android-WebView kann Blob-PDFs nicht selbst öffnen).
const $ = (s) => document.querySelector(s);

export async function showPdf(blob) {
	const pdfjs = await import('../../tracker/vendor/pdf.min.mjs');
	pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../tracker/vendor/pdf.worker.min.mjs', import.meta.url).href;
	const box = $('#viewerPages');
	box.innerHTML = '';
	$('#viewer').hidden = false;
	const doc = await pdfjs.getDocument({data: await blob.arrayBuffer()}).promise;
	const width = Math.min(window.innerWidth - 16, 900) * (window.devicePixelRatio || 1);
	for (let i = 1; i <= doc.numPages; i++) {
		const page = await doc.getPage(i);
		const base = page.getViewport({scale: 1});
		const viewport = page.getViewport({scale: width / base.width});
		const canvas = document.createElement('canvas');
		canvas.width = viewport.width;
		canvas.height = viewport.height;
		box.appendChild(canvas);
		await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
	}
}

$('#viewerClose').addEventListener('click', () => {
	$('#viewer').hidden = true;
	$('#viewerPages').innerHTML = '';
});
