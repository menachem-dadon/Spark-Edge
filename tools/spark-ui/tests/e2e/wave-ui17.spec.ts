// Wave UI-17: a screen comes before the press, the mark of the rail leaves with the press, and the window opens in one step.
import { expect, test, type Page, type Route } from '@playwright/test';
import { go, openApp, pushLive, said } from './helpers';

const GB = 1024 ** 3;
const rail = (page: Page, area: string) => page.locator(`.rail [data-area="${area}"]`);
// The files of the program that the page asked for.
function files(page: Page): string[] {
	const list: string[] = [];
	page.on('request', (request) => {
		if (request.resourceType() === 'script') list.push(request.url());
	});
	return list;
}
const working = (generating: boolean) => ({ models: { 'qwen3-30b-a3b': { generating, tokens_per_second: 3.1, engine: true } }, memory: { total_bytes: 16 * GB, available_bytes: 8 * GB } });

test.describe('the screens that come ahead (UI-17.2)', () => {
	test('the pointer over a button of the rail brings its screen, and the press asks for nothing more', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced', live: { metrics: working(true) } });
		const asked = files(page);
		await rail(page, 'activity').hover();
		await expect.poll(() => asked.filter((url) => /\/nodes\//.test(url)).length).toBeGreaterThan(0);
		await page.waitForTimeout(400);
		const before = asked.length;
		await rail(page, 'activity').click();
		await expect(page.locator('main h1:visible')).toHaveText('פעילות');
		const later = asked.slice(before).filter((url) => /\/nodes\//.test(url));
		expect(later).toEqual([]);
	});

	test('the focus of the keyboard brings the screen too', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced', live: { metrics: working(true) } });
		const asked = files(page);
		await rail(page, 'server').focus();
		await expect.poll(() => asked.filter((url) => /\/nodes\//.test(url)).length).toBeGreaterThan(0);
	});

	test('all of them come by themselves when nothing works, and none while a model writes', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced', live: { metrics: working(true) } });
		const asked = files(page);
		await page.waitForTimeout(3200);
		expect(asked).toEqual([]);
		await pushLive(page, { metrics: working(false) });
		await expect.poll(() => asked.filter((url) => /\/nodes\//.test(url)).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(6);
	});

	test('the battery saver brings nothing by itself', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		const status = (await (await page.request.get('/api/status')).json()) as Record<string, unknown>;
		await pushLive(page, { status: { ...status, power: { on_battery: true, saving_on_battery: true, saving: true } } });
		const asked = files(page);
		await page.waitForTimeout(3200);
		expect(asked.filter((url) => /\/nodes\//.test(url))).toEqual([]);
	});

	test('the mark of the rail leaves with the press, before the screen is here', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced', live: { metrics: working(true) } });
		let free: () => void = () => undefined;
		const held = new Promise<void>((resolve) => (free = resolve));
		const hold = async (route: Route) => {
			await held;
			await route.continue();
		};
		await page.route(/\/nodes\//, hold);
		await rail(page, 'tools').click();
		await expect(rail(page, 'tools')).toHaveAttribute('aria-current', 'page');
		await expect(rail(page, 'chat')).not.toHaveAttribute('aria-current', 'page');
		await expect(page).toHaveURL(/#\/chat$/);
		free();
		await expect(page).toHaveURL(/#\/tools$/);
		await expect(rail(page, 'tools')).toHaveAttribute('aria-current', 'page');
	});
});

test.describe('one opening (UI-17.3)', () => {
	test('the first data is asked once, before the screen draws', async ({ page }) => {
		const asked: string[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/test/') && request.method() === 'GET') asked.push(url.pathname + url.search);
		});
		// The first start of all also looks for conversations of the old UI, and then reads the list again.
		await openApp(page, 'chat');
		await page.request.post('/api/ui-preferences', { data: { values: { chatImport: { version: 2 } } } });
		// The window of Windows opens the bare address, which leads to the chats.
		for (const address of ['/#/chat', '/']) {
			await page.goto('about:blank');
			asked.length = 0;
			await page.goto(address);
			await expect.poll(() => page.evaluate(() => performance.getEntriesByName('spark:ready').length)).toBe(1);
			await page.waitForTimeout(400);
			for (const path of ['/api/events', '/api/application', '/api/ui-preferences', '/api/conversations', '/api/conversations?trash=1', '/api/projects', '/api/about']) expect(asked.filter((item) => item === path), `${address} ${path}`).toHaveLength(1);
		}
	});

	test('a list that is late does not hold the window back', async ({ page }) => {
		await page.route(/\/api\/(conversations|projects)/, async (route) => {
			if (route.request().method() === 'GET') await new Promise((next) => setTimeout(next, 8000));
			await route.continue().catch(() => undefined);
		});
		await page.request.post('/api/conversations', { data: { name: 'Late one', model: '', settings: {}, messages: [{ id: 'u', parent: null, children: [], role: 'user', content: 'x', created_at: 1 }], current: 'u' } });
		const began = Date.now();
		await page.goto('/#/chat');
		await expect(page.locator('[data-composer]')).toBeVisible();
		expect(Date.now() - began).toBeLessThan(7000);
		await expect(page.locator('.conv-list, .side, aside').first()).toBeVisible();
	});

	test('an answer that failed is asked again by the screen', async ({ page }) => {
		let refused = 0;
		await page.route('**/api/projects', (route) => (refused++ === 0 ? route.abort() : route.continue()));
		await openApp(page, 'chat');
		await expect.poll(() => refused).toBeGreaterThan(1);
	});
});

test.describe('the window of Windows (UI-17.4)', () => {
	test('the page draws out of sight, says so once, and clears when the window shows it', async ({ page }) => {
		await page.addInitScript(() => {
			const own = window as unknown as { sparkEdgeNative: boolean; sent: string[]; chrome: { webview: { postMessage: (text: string) => void } } };
			own.sparkEdgeNative = true;
			own.sent = [];
			own.chrome = { webview: { postMessage: (text) => void own.sent.push(text) } };
		});
		const drawn = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent.filter((text) => text === 'window:drawn').length);
		const opacity = () => page.evaluate(() => Number(getComputedStyle(document.querySelector('.app')!).opacity));
		await page.goto('/#/chat');
		await expect.poll(drawn).toBe(1);
		expect(await opacity()).toBeLessThan(0.01);
		await page.evaluate(() => dispatchEvent(new Event('spark-edge-visible')));
		await expect.poll(opacity).toBe(1);
		// A page that loads again is there at once.
		await page.reload();
		await expect(page.locator('[data-composer]')).toBeVisible();
		expect(await opacity()).toBe(1);
	});

	test('under the picture of the start the page is there at once, and the window fades the picture', async ({ page }) => {
		await page.addInitScript(() => {
			const own = window as unknown as { sparkEdgeNative: boolean; sent: string[]; chrome: { webview: { postMessage: (text: string) => void } } };
			own.sparkEdgeNative = true;
			own.sent = [];
			own.chrome = { webview: { postMessage: (text) => void own.sent.push(text) } };
		});
		await page.goto('/#/chat');
		await expect.poll(() => page.evaluate(() => (window as unknown as { sent: string[] }).sent.includes('window:drawn'))).toBe(true);
		const look = await page.evaluate(() => {
			dispatchEvent(new CustomEvent('spark-edge-visible', { detail: 'covered' }));
			const app = document.querySelector('.app')!;
			return { opacity: getComputedStyle(app).opacity, fades: app.getAnimations().length };
		});
		expect(look).toEqual({ opacity: '1', fades: 0 });
		// The window waits for this word, so the picture never clears over a page that is not there yet.
		await expect.poll(() => page.evaluate(() => (window as unknown as { sent: string[] }).sent.filter((text) => text.startsWith('window:') && !/theme|backdrop/.test(text)))).toEqual(['window:drawn', 'window:shown']);
	});
});

test.describe('waiting (UI-17.5)', () => {
	// Every state of the wait that the screen went through.
	async function stages(page: Page, delay: number): Promise<string[]> {
		await page.addInitScript(() => {
			const seen: string[] = [];
			(window as unknown as { stages: string[] }).stages = seen;
			new MutationObserver(() => {
				const now = document.querySelector<HTMLElement>('[data-waiting]')?.dataset.waiting ?? 'none';
				if (seen.at(-1) !== now) seen.push(now);
			}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-waiting'] });
		});
		await page.route('**/api/hardware', async (route) => {
			if (delay) await new Promise((next) => setTimeout(next, delay));
			await route.continue();
		});
		await openApp(page, 'chat', { level: 'advanced' });
		await page.evaluate(() => ((window as unknown as { stages: string[] }).stages.length = 0));
		await go(page, 'settings/engine');
		await page.waitForTimeout(delay + 700);
		return page.evaluate(() => (window as unknown as { stages: string[] }).stages);
	}

	// What comes fast shows no shape: wave-ui17.test.ts, with a clock of its own.
	test('what is late shows its shape, and the words are for a screen reader', async ({ page }) => {
		expect(await stages(page, 900)).toContain('shape');
		await expect(page.locator('[data-waiting]')).toHaveCount(0);
	});
});
