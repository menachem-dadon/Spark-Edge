// The lists of conversations and of models draw only the rows in sight, and a model that starts to load brings the screen with it.
import { expect, test, type Page } from '@playwright/test';
import { go, openApp, pushLive } from './helpers';
import { open } from './ui11-helpers';

const GB = 1024 ** 3;
const scroll = (page: Page, area: string) => page.locator(area);
const seen = (page: Page, area: string, row: string) =>
	page.evaluate(([area, row]) => {
		const view = document.querySelector(area!)!.getBoundingClientRect();
		return [...document.querySelectorAll<HTMLElement>(row!)].filter((node) => { const box = node.getBoundingClientRect(); return box.bottom > view.top + 1 && box.top < view.bottom - 1; }).map((node) => ({ key: node.dataset.row, place: Number(node.getAttribute('aria-posinset')), top: Math.round(node.getBoundingClientRect().top), height: Math.round(node.getBoundingClientRect().height) }));
	}, [area, row] as const);
// The rows in sight stand one after the other, with no hole between them and none twice.
async function whole(page: Page, area: string, row: string): Promise<void> {
	await expect.poll(async () => {
		const rows = await seen(page, area, row);
		return rows.length > 3 && rows.every((item, index) => !index || item.place === rows[index - 1]!.place + 1);
	}).toBe(true);
}

const library = (count: number, extra: (index: number) => object = () => ({})) =>
	Array.from({ length: count }, (_, index) => ({
		id: `model-${index}`, display_name: `Model ${String(index).padStart(3, '0')}`, path: `C:/Models/model-${index}.gguf`, size_bytes: (2 + (index % 9)) * GB, favorite: false, available: true, missing: false, last_used: 10_000 - index,
		metadata: { architecture: 'llama', context_length: 8192, block_count: 32 }, ...extra(index)
	}));
async function openModels(page: Page, count: number, options: Parameters<typeof openApp>[2] = {}): Promise<void> {
	await openApp(page, 'chat', { level: 'advanced', ...options });
	await pushLive(page, { library: { models: library(count), revision: 50, catalog_revision: 50 }, models: { data: [], stale: false } });
	await go(page, 'models');
	await expect(page.locator('.mrow').first()).toBeVisible();
}

test.describe('a long list of conversations', () => {
	test.beforeEach(async ({ page }) => {
		await open(page);
		await page.request.post('/api/test/chat', { data: { many: 2000 } });
		await expect(page.locator('.conv-row').nth(20)).toBeAttached();
	});

	test('has only the rows in sight and some around them, and the scroll bar is true', async ({ page }) => {
		await expect.poll(() => page.locator('.conv-row').count()).toBeLessThan(120);
		const row = await page.locator('.conv-row').nth(3).evaluate((node) => node.nextElementSibling!.getBoundingClientRect().top - node.getBoundingClientRect().top);
		const height = await scroll(page, '.conv-scroll').evaluate((node) => node.scrollHeight);
		expect(height).toBeGreaterThan(2000 * row);
		expect(height).toBeLessThan(2000 * row + 900);
		for (const part of [0.5, 0.93, 0.02, 1, 0]) {
			await scroll(page, '.conv-scroll').evaluate((node, to) => (node.scrollTop = to * node.scrollHeight), part);
			await whole(page, '.conv-scroll', '.conv-row');
			expect(Math.abs((await scroll(page, '.conv-scroll').evaluate((node) => node.scrollHeight)) - height)).toBeLessThan(4);
		}
		expect((await seen(page, '.conv-scroll', '.conv-row'))[0]!.place).toBe(1);
	});

	test('tells a screen reader the place of every row in the whole list', async ({ page }) => {
		await expect(page.locator('.convs')).toHaveRole('list');
		await scroll(page, '.conv-scroll').evaluate((node) => (node.scrollTop = node.scrollHeight / 2));
		await whole(page, '.conv-scroll', '.conv-row');
		const row = page.locator('.conv-row').nth(12);
		await expect(row).toHaveRole('listitem');
		expect(Number(await row.getAttribute('aria-setsize'))).toBeGreaterThanOrEqual(2000);
		expect(Number(await row.getAttribute('aria-posinset'))).toBeGreaterThan(500);
	});

	test('the Tab key goes from row to row, and a row that is scrolled away keeps the focus', async ({ page }) => {
		await scroll(page, '.conv-scroll').evaluate((node) => (node.scrollTop = 9000));
		await whole(page, '.conv-scroll', '.conv-row');
		const start = (await seen(page, '.conv-scroll', '.conv-row'))[4]!;
		await page.locator(`[data-row="${start.key}"] .conv`).focus();
		const place = () => page.evaluate(() => Number(document.activeElement?.closest('[data-row]')?.getAttribute('aria-posinset') ?? 0));
		// No row is left out, also far under the part that was drawn at first.
		for (let step = 1, last = start.place; step <= 45; step++) {
			await page.keyboard.press('Tab');
			const now = await place();
			expect(now - last).toBeLessThanOrEqual(1);
			expect(now).toBeGreaterThanOrEqual(last);
			last = now;
		}
		const held = await place();
		expect(held).toBeGreaterThan(start.place + 20);
		await scroll(page, '.conv-scroll').evaluate((node) => (node.scrollTop = 0));
		await whole(page, '.conv-scroll', '.conv-row');
		expect(await place()).toBe(held);
		await page.keyboard.press('Shift+Tab');
		expect(held - (await place())).toBeLessThanOrEqual(1);
		// From before the list the focus comes to its first row, and from after it to the last one.
		await page.locator('.conv-proj.add').focus();
		await page.keyboard.press('Tab');
		expect(await place()).toBe(1);
		await page.locator('.conv-foot a').first().focus();
		await page.keyboard.press('Shift+Tab');
		expect(await place()).toBeGreaterThanOrEqual(2000);
	});

	test('a menu and a new name work on a row far down', async ({ page }) => {
		await scroll(page, '.conv-scroll').evaluate((node) => (node.scrollTop = node.scrollHeight / 2));
		await whole(page, '.conv-scroll', '.conv-row');
		const { key } = (await seen(page, '.conv-scroll', '.conv-row'))[6]!;
		const row = page.locator(`[data-row="${key}"]`);
		await row.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		await page.keyboard.type('שם חדש לגמרי');
		await page.keyboard.press('Enter');
		await expect(row.locator('.t')).toHaveText('שם חדש לגמרי');
		await expect(row.locator('.conv')).toBeFocused();
	});
});

test.describe('a long list of models', () => {
	test('has only the rows in sight, as rows and as cards', async ({ page }) => {
		await openModels(page, 340);
		await page.waitForTimeout(600);
		expect(await page.locator('.mrow').count()).toBeLessThan(60);
		await expect(page.locator('.mrow').first()).toHaveAttribute('aria-setsize', '340');
		for (const part of [0.5, 1, 0.2, 0]) {
			await scroll(page, '.page-scroll').evaluate((node, to) => (node.scrollTop = to * node.scrollHeight), part);
			await whole(page, '.page-scroll', '.mrow');
		}
		await page.locator('.toolbar').getByText('רשת').or(page.getByLabel('רשת', { exact: true })).first().click();
		await expect(page.locator('.mcard').first()).toBeVisible();
		for (const part of [0.5, 1, 0.2]) {
			await scroll(page, '.page-scroll').evaluate((node, to) => (node.scrollTop = to * node.scrollHeight), part);
			await whole(page, '.page-scroll', '.mcard');
			// The cards of one line have one top.
			const tops = await seen(page, '.page-scroll', '.mcard');
			const lines = Map.groupBy(tops, ({ top }) => top);
			for (const line of [...lines.values()].slice(0, -1)) expect(line.length).toBe([...lines.values()][0]!.length);
		}
		expect(await page.locator('.mcard').count()).toBeLessThan(120);
	});

	// A title of a group that was no longer drawn let the cards after it flow into the line above, and the list threw the screen back.
	test('the cards go down to the end with no step back, also under titles', async ({ page }) => {
		for (const count of [38, 340]) {
			await openModels(page, count);
			await pushLive(page, { models: { data: [{ id: 'model-1', status: { value: 'loaded' } }], stale: false } });
			await page.locator('.toolbar').getByText('רשת').or(page.getByLabel('רשת', { exact: true })).first().click();
			await expect(page.locator('.mcard').first()).toBeVisible();
			const places = await scroll(page, '.page-scroll').evaluate(async (node) => {
				const places = [0];
				for (let step = 0; step < 400; step++) {
					node.scrollTop += 300;
					await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
					places.push(Math.round(node.scrollTop - 0));
					if (node.scrollTop + node.clientHeight >= node.scrollHeight - 2) break;
				}
				return { places, left: node.scrollHeight - node.clientHeight - node.scrollTop };
			});
			expect(places.left).toBeLessThan(3);
			const back = places.places.filter((place, at) => at > 0 && place < places.places[at - 1]!);
			expect(back).toEqual([]);
			await whole(page, '.page-scroll', '.mcard');
		}
	});
});

test.describe('a model that starts to load', () => {
	const box = (page: Page) => page.locator('.page-scroll');
	// Loading it from the row that has the number, far down the list.
	async function loadFar(page: Page, number: number, count: number): Promise<number> {
		const row = page.locator('.mrow', { hasText: `Model ${String(number).padStart(3, '0')}` });
		// The rows are about as tall as each other, and the list learns their height on the way.
		await expect.poll(async () => {
			await box(page).evaluate((node, part) => (node.scrollTop = part * node.scrollHeight - node.clientHeight / 2), (number + 0.5) / count);
			return row.count();
		}).toBe(1);
		await expect(row).toBeVisible();
		await page.waitForTimeout(400);
		const from = await box(page).evaluate((node) => node.scrollTop);
		// The manager of the test takes a moment, as the real one does.
		await row.locator('.swap-btn').click();
		return from;
	}

	test('goes up with the screen behind it, the other rows make room, and the focus stays on its button', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await openModels(page, 60);
		const watch = page.evaluate(async () => {
			const seen: { scroll: number; top: number | null }[] = [];
			const view = document.querySelector('.page-scroll')!;
			// Until a moment after the way, which starts late on a slow computer.
			let far = false;
			let end = performance.now() + 20_000;
			while (performance.now() < end) {
				await new Promise(requestAnimationFrame);
				if (!far) far = view.scrollTop > 1000;
				else if (view.scrollTop < 1) end = Math.min(end, performance.now() + 500);
				const top = [...document.querySelectorAll('.mrow')].find((row) => row.textContent?.includes('Model 030'))?.getBoundingClientRect().top;
				seen.push({ scroll: view.scrollTop, top: top === undefined ? null : top - view.getBoundingClientRect().top });
			}
			return seen;
		});
		const from = await loadFar(page, 30, 60);
		const row = page.locator('.mrow', { hasText: 'Model 030' });
		await expect(page.locator('[data-group="loaded"]')).toBeInViewport();
		await expect(row).toBeInViewport({ ratio: 1 });
		await expect.poll(() => box(page).evaluate((node) => node.scrollTop)).toBeLessThan(120);
		await expect(row.locator('.swap-btn')).toBeFocused();
		const looks = await watch;
		const places = looks.map((look) => look.scroll).slice(looks.findIndex((look) => look.scroll >= from - 1));
		// A way and not a jump: several pictures between the two places, and it never turns back.
		expect(places.filter((place) => place > 200 && place < from - 200).length).toBeGreaterThan(2);
		// The model itself stays in sight on its way.
		const view = await box(page).evaluate((node) => node.clientHeight);
		for (const look of looks.filter(({ scroll }) => scroll > 200 && scroll < from - 200)) {
			expect(look.top).not.toBeNull();
			expect(look.top!).toBeGreaterThan(-140);
			expect(look.top!).toBeLessThan(view + 60);
		}
	});

	// The event comes from inside the page, on the way: a slow test computer would be there before a real hand.
	for (const [name, kind] of [['a wheel', 'wheel'], ['a key', 'keydown'], ['a press', 'pointerdown'], ['a touch', 'touchstart']] as const) {
		test(`${name} of the user stops the way at once`, async ({ page }) => {
			await page.emulateMedia({ reducedMotion: 'no-preference' });
			await openModels(page, 200);
			const stopped = page.evaluate(async (kind) => {
				const view = document.querySelector('.page-scroll')!;
				const frame = () => new Promise(requestAnimationFrame);
				while (view.scrollTop < 6000) await frame();
				while (!document.querySelector('[data-lead]')) await frame();
				const from = view.scrollTop;
				while (view.scrollTop > from - 60) await frame();
				view.querySelector('.mrow')!.dispatchEvent(new Event(kind, { bubbles: true }));
				const at = view.scrollTop;
				await new Promise((next) => setTimeout(next, 700));
				return { from, at, later: view.scrollTop, lead: document.querySelectorAll('[data-lead]').length };
			}, kind);
			await loadFar(page, 150, 200);
			const { at, later, lead } = await stopped;
			expect(at).toBeGreaterThan(0);
			expect(Math.abs(later - at)).toBeLessThan(5);
			expect(lead).toBe(0);
		});
	}

	test('with less motion the screen is there at once', async ({ page }) => {
		await openModels(page, 60);
		await loadFar(page, 30, 60);
		await expect(page.locator('[data-group="loaded"]')).toBeInViewport();
		await expect(page.locator('.mrow', { hasText: 'Model 030' })).toBeInViewport({ ratio: 1 });
		expect(await page.evaluate(() => document.getAnimations().filter((item) => (item.effect as KeyframeEffect).target?.matches('.mrow')).length)).toBe(0);
	});

	test('a load that started somewhere else leaves the screen where it is', async ({ page }) => {
		await openModels(page, 60);
		await box(page).evaluate((node) => (node.scrollTop = 1500));
		await whole(page, '.page-scroll', '.mrow');
		const before = (await seen(page, '.page-scroll', '.mrow'))[2]!;
		await pushLive(page, { models: { data: [{ id: 'model-3', status: { value: 'loading' } }], stale: false } });
		await expect(page.locator('[data-group="loaded"]')).toBeAttached();
		await page.waitForTimeout(500);
		const after = (await seen(page, '.page-scroll', '.mrow')).find((row) => row.key === before.key);
		expect(Math.abs(after!.top - before.top)).toBeLessThan(3);
	});
});
