// Wave UI-19, with the motion on: the "?" that floats, "saved" and the arrow back, the bar at the bottom and the numbers of the strip
// come and go softly, and nothing around them moves in any picture. This file runs alone, after the other groups (run-groups.mjs).
import { expect, test, type Page } from '@playwright/test';
import { go, openApp, pushLive } from './helpers';
import { ask, expectStill, helpTip, leave, remember, shifts, watchShifts } from './still';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

const GB = 1024 ** 3;
const QWEN = 'qwen3-30b-a3b';

interface Look {
	opacity: number;
	places: string;
}

// How clear a part is in every picture from now on, and where its neighbors are.
async function watch(page: Page, part: string, neighbors: string): Promise<() => Promise<Look[]>> {
	await page.evaluate(
		([part, neighbors]) => {
			const looks: { opacity: number; places: string }[] = [];
			let on = true;
			const tick = () => {
				if (!on) return;
				const node = document.querySelector(part!);
				const places = [...document.querySelectorAll(neighbors!)].map((item) => item.getBoundingClientRect()).map(({ x, y, width, height }) => [x, y, width, height].map((side) => side.toFixed(1)).join(' '));
				looks.push({ opacity: node?.checkVisibility({ visibilityProperty: true }) ? Number(getComputedStyle(node).opacity) : 0, places: places.join(', ') });
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
			(window as unknown as { looks: () => unknown }).looks = () => ((on = false), looks);
		},
		[part, neighbors]
	);
	return () => page.evaluate(() => (window as unknown as { looks: () => { opacity: number; places: string }[] }).looks());
}

const between = (looks: Look[]) => looks.filter(({ opacity }) => opacity > 0.02 && opacity < 0.98).length;
const places = (looks: Look[]) => new Set(looks.map((look) => look.places)).size;

test('the "?" comes and goes softly, and the page under it stays', async ({ page }) => {
	await openApp(page, 'settings/general');
	const sign = page.locator('.srow .ask').first();
	await page.mouse.move(2, 2);
	await page.waitForTimeout(400);
	await remember(page);
	await watchShifts(page);
	const looks = await watch(page, '.tip.help', '.srow, .srow-title, .srow-control');
	await ask(sign);
	await page.waitForTimeout(400);
	await expect(helpTip(page)).toHaveCSS('opacity', '1');
	await expectStill(page);
	await leave(page);
	await page.waitForTimeout(300);
	const seen = await looks();
	expect(between(seen)).toBeGreaterThan(1);
	expect(places(seen)).toBe(1);
	await expectStill(page);
	expect(await shifts(page)).toEqual([]);
});

test('"saved" and the arrow back come and go softly in their kept place', async ({ page }) => {
	await openApp(page, 'settings/general');
	const row = page.locator('.srow').filter({ hasText: 'התראות של Windows' });
	await row.scrollIntoViewIfNeeded();
	await page.waitForTimeout(400);
	const looks = await watch(page, '.srow:has(.saved.on) .saved', '.srow, .srow-title, .srow-control');
	await row.getByRole('switch').click();
	await expect(row.locator('.saved.on')).toBeVisible();
	await expect(row.locator('.saved.on')).toHaveCount(0, { timeout: 5_000 });
	const seen = await looks();
	expect(Math.max(...seen.map(({ opacity }) => opacity))).toBe(1);
	expect(places(seen)).toBe(1);
});

test('the bar at the bottom comes and goes over the page', async ({ page }) => {
	await openApp(page, 'server', { level: 'advanced' });
	await page.waitForTimeout(500);
	await remember(page);
	await watchShifts(page);
	const looks = await watch(page, '.float-bar .banner', '.page .card, .srow, .srow-control');
	const status = (pending: boolean) => page.evaluate(() => fetch('/api/status').then((answer) => answer.json())).then((now) => pushLive(page, { status: { ...now, pending } }));
	await status(true);
	await expect(page.locator('.float-bar .banner')).toBeVisible();
	await page.waitForTimeout(500);
	await expectStill(page);
	await status(false);
	await expect(page.locator('.float-bar .banner')).toHaveCount(0);
	const seen = await looks();
	expect(between(seen)).toBeGreaterThan(1);
	expect(places(seen)).toBe(1);
	expect(await shifts(page)).toEqual([]);
});

test('the speed in the strip changes its color and nothing else, and what is beside it stays in its place', async ({ page }) => {
	const engine = (value: string, speed = 0, writes = false) => ({
		models: { data: [{ id: QWEN, status: { value } }], stale: false },
		metrics: {
			models: { [QWEN]: { generating: writes, writing: writes, tokens_per_second: speed, prompt_tokens_per_second: 40, drive_bytes_per_second: 0, engine: true, paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 900, bytes_read: 1 } } },
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	});
	await openApp(page, 'settings/general', { level: 'advanced', live: engine('loaded') });
	await go(page, 'models');
	const slot = (name: string) => page.locator(`.engine-strip [data-strip="${name}"]`);
	await expect(slot('memory')).toBeVisible();
	await page.waitForTimeout(500);
	const looks = await watch(page, '.engine-strip [data-strip="speed"]', '.engine-strip [data-strip="speed"], .engine-strip [data-strip="memory"], .engine-strip .tier, .engine-strip [data-strip="state"] b');
	const colors: string[] = [];
	for (const [speed, writes] of [[3.1, true], [3.1, false], [104.8, true], [104.8, false]] as const) {
		await pushLive(page, engine('loaded', speed, writes));
		await expect(slot('speed')).toHaveText(speed < 100 ? /3\.1/ : /105/);
		await expect.poll(() => slot('speed').getAttribute('data-tip')).toBe(writes ? null : 'המהירות בתשובה האחרונה');
		await page.waitForTimeout(450);
		colors.push(await slot('speed').locator('b').evaluate((node) => getComputedStyle(node).color));
	}
	const seen = await looks();
	expect(colors[0]).toBe(colors[2]);
	expect(colors[1]).toBe(colors[3]);
	expect(colors[0]).not.toBe(colors[1]);
	expect(Math.min(...seen.map(({ opacity }) => opacity))).toBe(1);
	expect(places(seen)).toBe(1);
});
