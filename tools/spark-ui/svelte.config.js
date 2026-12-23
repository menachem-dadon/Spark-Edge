import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// CMake sets SPARK_UI_OUT_DIR to a folder in the build tree. A manual build writes to ./dist.
const outDir = process.env.SPARK_UI_OUT_DIR ?? './dist';
// The manager serves the UI under /. The hash router cannot use relative asset URLs, so the base is fixed here.
const base = process.env.SPARK_UI_BASE ?? '';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	compilerOptions: {
		runes: true
	},
	kit: {
		adapter: adapter({
			// With the hash router the app is one page, index.html, and every route lives after the #. No fallback page is needed.
			assets: outDir,
			pages: outDir,
			precompress: false,
			strict: true
		}),
		// Scripts run only from Spark Edge itself. The start script gets a hash, so no inline script runs without it.
		// Styles allow inline values, because components set CSS variables and positions on elements.
		csp: {
			mode: 'hash',
			directives: {
				'default-src': ['self'],
				'script-src': ['self'],
				'style-src': ['self', 'unsafe-inline'],
				// blob: only for a picture that the app itself draws, as a diagram in a Word file. A message cannot make such an address.
				'img-src': ['self', 'blob:'],
				'font-src': ['self'],
				'connect-src': ['self'],
				'object-src': ['none'],
				'base-uri': ['self'],
				'form-action': ['self']
			}
		},
		// The code is split by screen and library (wave UI-8): the first view loads only the start of the app, and the
		// heavy libraries (diagrams, math, PDF, code colors) load when a message needs them. The manager serves every file.
		output: {
			bundleStrategy: 'split'
		},
		paths: {
			base
		},
		router: { type: 'hash' },
		// The brand mark lives in assets/branding, so there is one copy for the app, Windows and the docs.
		alias: { $brand: '../../assets/branding' }
	},
	preprocess: [vitePreprocess()]
};

export default config;
