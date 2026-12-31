// Wave UI-20, with the motion on: the mark and the name of a model go with the user from the library to the page of the model, and
// back to the row. This file runs alone, after the other groups (run-groups.mjs).
import { expect, test, type Page } from '@playwright/test';
import { go, openApp } from './helpers';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

const GB = 1024 ** 3;
const many = Array.from({ length: 30 }, (_, index) => ({
	id: `m${index}`, display_name: `Model ${String(index).padStart(2, '0')}`, path: `C:/Models/model-${index}.gguf`, size_bytes: 2 * GB, favorite: false, available: true, missing: false, draft_only: false, last_used: 1000 - index, added_ms: 5000 + index, metadata: {}
}));
const live = { library: { models: many, revision: 3, catalog_revision: 1 }, models: { data: many.map(({ id }) => ({ id, status: { value: 'unloaded' } })), stale: false } };

interface Picture {
	// The middle of the name that goes, and how tall it is. None between the ways.
	name: { x: number; y: number; height: number } | null;
	mark: boolean;
	title: number;
	scroll: number;
}

// What every picture shows from now on.
async function film(page: Page): Promise<() => Promise<Picture[]>> {
	await page.evaluate(() => {
		const pictures: unknown[] = [];
		let on = true;
		const tick = () => {
			if (!on) return;
			const node = document.querySelector('[data-carried="name"]');
			const box = node?.getBoundingClientRect();
			const title = document.querySelector('.mhead h1 bdi');
			pictures.push({ name: box ? { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height } : null, mark: !!document.querySelector('[data-carried="mark"]'), title: title ? Number(getComputedStyle(title).opacity) : -1, scroll: document.querySelector('.page-scroll')?.scrollTop ?? 0 });
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		(window as unknown as { film: () => unknown }).film = () => ((on = false), pictures);
	});
	return () => page.evaluate(() => (window as unknown as { film: () => Picture[] }).film());
}

const middle = async (page: Page, selector: string) => {
	const box = (await page.locator(selector).boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const carried = (page: Page) => page.locator('[data-carried]');
// The library, with the code of the page of a model there already, so the way to it starts at once.
async function library(page: Page, locale: 'he' | 'en' = 'he'): Promise<void> {
	await openApp(page, 'models', { locale, live });
	await expect(page.locator(nameOf('m0'))).toBeVisible();
	await go(page, 'models/m0');
	await expect(page.locator('.mhead h1')).toBeVisible();
	await page.waitForTimeout(1200);
	await go(page, 'models');
	await expect(page.locator(nameOf('m0'))).toBeVisible();
	await page.waitForTimeout(1200);
	await expect(carried(page)).toHaveCount(0);
}
const nameOf = (id: string) => `#models-panel [data-model="${id}"] [data-model-name] bdi`;

for (const locale of ['he', 'en'] as const) {
	test(`a model goes with the user to its page and back to its row, ${locale}`, async ({ page }) => {
		await library(page, locale);
		const from = await middle(page, nameOf('m3'));
		let end = await film(page);
		await page.locator(nameOf('m3')).click();
		await expect(page.locator('.mhead h1')).toContainText('Model 03');
		await expect(carried(page)).toHaveCount(0);
		await page.waitForTimeout(100);
		const to = await middle(page, '.mhead h1 bdi');
		const there = (await end()).filter(({ name }) => name);
		expect(there.length).toBeGreaterThan(4);
		expect(there.every(({ mark, title }) => mark && title === 0)).toBe(true);
		// It starts near the row and ends at the title, and every picture is on the way between them.
		const [first, last] = [there[0]!.name!, there.at(-1)!.name!];
		expect(Math.abs(first.y - from.y)).toBeLessThan(Math.abs(to.y - from.y) * 0.4);
		expect(Math.hypot(last.x - to.x, last.y - to.y)).toBeLessThan(3);
		await expect(page.locator('.mhead h1 bdi')).toHaveCSS('opacity', '1');

		end = await film(page);
		await page.locator('.mhead .back-link').click();
		await expect(page.locator(nameOf('m3'))).toBeVisible();
		await expect(carried(page)).toHaveCount(0);
		await page.waitForTimeout(100);
		const back = (await end()).filter(({ name }) => name);
		expect(back.length).toBeGreaterThan(4);
		expect(await middle(page, nameOf('m3'))).toEqual(from);
		expect(Math.hypot(back.at(-1)!.name!.x - from.x, back.at(-1)!.name!.y - from.y)).toBeLessThan(3);
		await expect(page.locator(nameOf('m3'))).toHaveCSS('opacity', '1');
		await expect(page.locator(`${nameOf('m3')}`).locator('xpath=ancestor::a')).toBeFocused();
	});
}

test('a row far down the list is where it was, and the model lands in it', async ({ page }) => {
	await library(page);
	const list = page.locator('.page-scroll');
	await list.evaluate((node) => (node.scrollTop = 1200));
	await page.locator(nameOf('m18')).scrollIntoViewIfNeeded();
	await page.waitForTimeout(500);
	const from = await middle(page, nameOf('m18'));
	const top = await list.evaluate((node) => node.scrollTop);
	await page.locator(nameOf('m18')).click();
	await expect(page.locator('.mhead h1')).toContainText('Model 18');
	await page.waitForTimeout(1200);
	const end = await film(page);
	await page.locator('.mhead .back-link').click();
	await expect(page.locator(nameOf('m18'))).toBeVisible();
	await page.waitForTimeout(1200);
	const pictures = await end();
	const back = pictures.filter(({ name }) => name);
	expect(back.length).toBeGreaterThan(4);
	const now = await middle(page, nameOf('m18'));
	expect(Math.abs(now.y - from.y)).toBeLessThan(2);
	expect(Math.hypot(back.at(-1)!.name!.x - now.x, back.at(-1)!.name!.y - now.y)).toBeLessThan(4);
	// The list stands at its place from its first picture.
	expect(back.every(({ scroll }) => Math.abs(scroll - top) < 2)).toBe(true);
});

test('a press on "back" in the middle turns the model around, without a jump', async ({ page }) => {
	await library(page);
	// Ten times slower, so a slow computer shows the whole way too.
	await page.evaluate(() => {
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (...values) {
			const animation = animate.apply(this, values);
			if ((this as HTMLElement).dataset?.carried) animation.playbackRate = 0.1;
			return animation;
		};
	});
	const end = await film(page);
	await page.locator(nameOf('m4')).click();
	await expect(page.locator('.mhead h1')).toContainText('Model 04');
	await page.waitForTimeout(1500);
	const half = (await page.locator('[data-carried="name"]').boundingBox())!;
	await page.locator('.mhead .back-link').click();
	await expect(page.locator(nameOf('m4'))).toBeVisible();
	await page.waitForTimeout(600);
	const row = await middle(page, nameOf('m4'));
	const way = (await end()).filter(({ name }) => name).map(({ name }) => name!);
	// It was on its way, far from the row and from the title, and it turned there.
	expect(row.y - half.y).toBeGreaterThan(60);
	expect(half.y - way.at(-1)!.y).toBeLessThan(60);
	const steps = way.slice(1).map(({ x, y }, at) => Math.hypot(x - way[at]!.x, y - way[at]!.y));
	expect(Math.max(...steps)).toBeLessThan(60);
	expect(new Set(way.map(({ y }) => Math.round(y))).size).toBeGreaterThan(10);
});

test('nothing stays behind: another screen, a wheel, and a model that is gone', async ({ page }) => {
	await library(page);
	// Another screen in the middle of the way.
	await page.evaluate((selector) => document.querySelector<HTMLElement>(selector)!.closest('a')!.click(), nameOf('m2'));
	await carried(page).first().waitFor();
	await page.evaluate(() => (location.hash = '#/server'));
	await expect(page.locator('.hero-status')).toBeVisible();
	await expect(carried(page)).toHaveCount(0);
	// A wheel puts it in its place at once.
	await go(page, 'models');
	await page.waitForTimeout(300);
	await page.evaluate((selector) => document.querySelector<HTMLElement>(selector)!.closest('a')!.click(), nameOf('m2'));
	await carried(page).first().waitFor();
	await page.mouse.move(640, 500);
	await page.mouse.wheel(0, 200);
	await expect(carried(page)).toHaveCount(0, { timeout: 300 });
	await expect(page.locator('.mhead h1 bdi')).toHaveCSS('opacity', '1');
	// The row is not there any more: the library comes as any other screen.
	await page.request.post('/api/test/live', { data: { library: { ...live.library, models: many.filter(({ id }) => id !== 'm2'), revision: 4 } } });
	await page.locator('.mhead .back-link').click();
	await expect(page.locator('#models-panel [data-model]').first()).toBeVisible();
	await expect(carried(page)).toHaveCount(0);
});

test('with less motion the page is there at once', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await openApp(page, 'models', { live });
	const end = await film(page);
	await page.locator(nameOf('m1')).click();
	await expect(page.locator('.mhead h1')).toContainText('Model 01');
	await page.waitForTimeout(300);
	expect((await end()).filter(({ name }) => name)).toEqual([]);
	await expect(page.locator('.mhead h1 bdi')).toHaveCSS('opacity', '1');
});
