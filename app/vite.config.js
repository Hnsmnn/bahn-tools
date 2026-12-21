import {defineConfig} from 'vite';

export default defineConfig({
	base: './',
	build: {outDir: 'dist', emptyOutDir: true, target: 'es2022'},
	// Tracker- und Splitter-Code liegen eine Ebene höher und werden mitbenutzt.
	server: {fs: {allow: ['..']}},
});
