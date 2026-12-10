import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { tokensToCss } from './src/lib/design-system/tokens';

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

// The manager listens on 127.0.0.1:18080. In development the API goes through the dev server.
const manager = process.env.SPARK_MANAGER_ORIGIN ?? 'http://127.0.0.1:18080';

export default defineConfig({
	build: {
		assetsInlineLimit: 0,
		chunkSizeWarningLimit: 1024,
		minify: true,
		target: 'es2022'
	},
	plugins: [sparkTokens(), sparkErrors(), sveltekit(), svelteTesting()],
	server: {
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
