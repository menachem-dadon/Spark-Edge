import { defineConfig } from '@playwright/test';

const port = Number(process.env.SPARK_UI_TEST_PORT ?? 4179);

// The tests run in Microsoft Edge, the same engine as the WebView2 window of Spark Edge.
export default defineConfig({
	testDir: 'tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: 0,
	reporter: [['list']],
	timeout: 60_000,
	use: {
		baseURL: `http://127.0.0.1:${port}`,
		channel: 'msedge',
		viewport: { width: 1400, height: 900 },
		locale: 'he-IL',
		contextOptions: { reducedMotion: 'reduce' }
	},
	webServer: {
		// The group runner and the build script use the UI that is already built.
		command: `${process.env.SPARK_UI_TEST_PREBUILT ? '' : 'npm run build && '}node tests/e2e/server.mjs`,
		url: `http://127.0.0.1:${port}/`,
		reuseExistingServer: false,
		timeout: 180_000,
		env: { SPARK_UI_TEST_PORT: String(port) }
	}
});
