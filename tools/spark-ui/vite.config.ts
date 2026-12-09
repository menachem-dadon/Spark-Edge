import { sveltekit } from '@sveltejs/kit/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { tokensToCss } from './src/lib/design-system/tokens';

const TOKENS_ID = 'virtual:spark-tokens.css';

// Turns tokens.ts into a stylesheet at build time, so CSS and the contrast tests read one source.
function sparkTokens(): Plugin {
	return {
		name: 'spark-tokens',
		resolveId: (id) => (id === TOKENS_ID ? '\0' + TOKENS_ID : undefined),
		load: (id) => (id === '\0' + TOKENS_ID ? tokensToCss() : undefined)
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
	plugins: [sparkTokens(), sveltekit(), svelteTesting()],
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
