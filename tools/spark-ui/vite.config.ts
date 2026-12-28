import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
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
const VENDORS_ID = 'virtual:spark-vendors';
const VENDORS_FOLDER = new URL('./src/lib/assets/vendors/', import.meta.url);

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

// The logos of the model makers. Vite would write the address of each of the 132 files into the start of the app, twice. Here
// they share one folder, with a hash of them all in its name, so the app keeps that name and the endings that are not svg.
function sparkVendors(): Plugin {
	const files = readdirSync(VENDORS_FOLDER)
		.sort()
		.map((name) => ({ name, source: readFileSync(new URL(name, VENDORS_FOLDER)) }));
	const hash = createHash('sha256');
	for (const { name, source } of files) hash.update(name).update(source);
	const folder = `_app/immutable/vendors-${hash.digest('hex').slice(0, 8)}`;
	const endings = Object.fromEntries(files.map(({ name }) => name.split('.')).filter(([, ending]) => ending !== 'svg'));
	const types: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml' };
	return {
		name: 'spark-vendors',
		resolveId: (id) => (id === VENDORS_ID ? '\0' + VENDORS_ID : undefined),
		load: (id) => (id === '\0' + VENDORS_ID ? `export const folder = ${JSON.stringify(`/${folder}`)};\nexport const endings = ${JSON.stringify(endings)};` : undefined),
		generateBundle() {
			if (this.environment.name !== 'client') return;
			for (const { name, source } of files) this.emitFile({ type: 'asset', fileName: `${folder}/${name}`, source });
		},
		configureServer(server) {
			server.middlewares.use(`/${folder}`, (request, response, next) => {
				const file = files.find(({ name }) => `/${name}` === request.url);
				if (!file) return next();
				response.setHeader('Content-Type', types[file.name.split('.')[1] ?? ''] ?? 'application/octet-stream');
				response.end(file.source);
			});
		}
	};
}

// The symbolic math library for the code box (nerdamer, MIT, with big-integer and decimal.js). Its source, with the license,
// is in the vendors folder. It becomes one file, nerdamer.js, that loads only when a tool needs it.
function sparkMath(): Plugin {
	const vendors = fileURLToPath(new URL('./vendors', import.meta.url));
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
	plugins: [sparkTokens(), sparkErrors(), sparkVendors(), sparkMath(), sparkLicenses(), sveltekit(), svelteTesting()],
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
