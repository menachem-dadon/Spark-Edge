import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { build } from 'esbuild';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { tokensToCss } from './src/lib/design-system/tokens';
import { bundleParts, fixedParts } from './licenses';

const TOKENS_ID = 'virtual:spark-tokens.css';
const ERRORS_ID = 'virtual:spark-errors';
const ERRORS_FILE = fileURLToPath(new URL('../sparkmoe/errors.json', import.meta.url));

// Turns tokens.ts into a stylesheet at build time, so CSS and the contrast tests read one source.
function sparkTokens(): Plugin {
	return {
		name: 'spark-tokens',
		resolveId: (id) => (id === TOKENS_ID ? '\0' + TOKENS_ID : undefined),
		load: (id) => (id === '\0' + TOKENS_ID ? tokensToCss() : undefined)
	};
}

// The error messages of the manager (tools/sparkmoe/errors.json), so the UI shows the same Hebrew text for each error code.
function sparkErrors(): Plugin {
	return {
		name: 'spark-errors',
		resolveId: (id) => (id === ERRORS_ID ? '\0' + ERRORS_ID : undefined),
		load(id) {
			if (id !== '\0' + ERRORS_ID) return undefined;
			this.addWatchFile(ERRORS_FILE);
			const catalog = JSON.parse(readFileSync(ERRORS_FILE, 'utf8')) as Record<string, { he: string; en: string }>;
			const messages = Object.fromEntries(Object.entries(catalog).map(([code, entry]) => [code, { he: entry.he, en: entry.en }]));
			return `export default ${JSON.stringify(messages)};`;
		}
	};
}

// The symbolic math library for the code box (nerdamer, MIT, with big-integer and decimal.js). Its source, with the license,
// is in tools/ui/src/lib/vendors. It becomes one file, nerdamer.js, that loads only when a tool needs it.
function sparkMath(): Plugin {
	const vendors = fileURLToPath(new URL('../ui/src/lib/vendors', import.meta.url));
	let bundle: Promise<string> | undefined;
	const text = () =>
		(bundle ??= build({
			alias: { 'big-integer': `${vendors}/big-integer/BigInteger.js`, 'decimal.js': `${vendors}/decimal.js/decimal.js` },
			bundle: true,
			entryPoints: [`${vendors}/nerdamer-prime/all.js`],
			format: 'iife',
			globalName: 'nerdamer',
			logLevel: 'silent',
			minify: true,
			write: false
		}).then((result) => result.outputFiles[0]?.text ?? ''));
	return {
		name: 'spark-math',
		async generateBundle() {
			if (this.environment.name === 'client') this.emitFile({ type: 'asset', fileName: 'nerdamer.js', source: await text() });
		},
		configureServer(server) {
			server.middlewares.use('/nerdamer.js', (_request, response) => {
				response.setHeader('Content-Type', 'text/javascript');
				void text().then((source) => response.end(source));
			});
		}
	};
}

// The manager listens on 127.0.0.1:7272. In development the API goes through the dev server.
const manager = process.env.SPARK_MANAGER_ORIGIN ?? 'http://127.0.0.1:7272';

// licenses.json: what is in the program and under which license, for Settings > About. In development only the fixed parts.
function sparkLicenses(): Plugin {
	const fixed = () => fixedParts(fileURLToPath(new URL('../..', import.meta.url)), fileURLToPath(new URL('.', import.meta.url)));
	return {
		name: 'spark-licenses',
		generateBundle() {
			if (this.environment.name !== 'client') return;
			this.emitFile({ type: 'asset', fileName: 'licenses.json', source: JSON.stringify({ parts: [...fixed(), ...bundleParts(this.getModuleIds())] }) });
		},
		configureServer(server) {
			server.middlewares.use('/licenses.json', (_request, response) => {
				response.setHeader('Content-Type', 'application/json');
				response.end(JSON.stringify({ parts: fixed() }));
			});
		}
	};
}

export default defineConfig({
	build: {
		assetsInlineLimit: 0,
		chunkSizeWarningLimit: 1024,
		minify: true,
		target: 'es2022'
	},
	plugins: [sparkTokens(), sparkErrors(), sparkMath(), sparkLicenses(), sveltekit(), svelteTesting()],
	server: {
		fs: { allow: ['../../assets/branding'] },
		proxy: {
			'/api': manager
		}
	},
	test: {
		environment: 'jsdom',
		globals: true,
		include: ['tests/unit/**/*.test.ts'],
		setupFiles: ['./tests/unit/setup.ts']
	}
});
