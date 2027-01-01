// The fixes of 1 January 2027: the mark over the rail, the check boxes, the units inside their boxes, the line under a head, the
// scroll bars, and the tips while a list scrolls.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive } from './helpers';
import { expectStill, remember } from './still';
import { loaded, menuOf, row, store } from './ui11-helpers';

const GB = 1024 ** 3;
const middle = async (node: Locator) => {
	const box = (await node.boundingBox())!;
	return box.x + box.width / 2;
};
const manyModels = (count: number) => ({
	library: {
		models: Array.from({ length: count }, (_, index) => ({
			id: `model-${index}`, display_name: `Model ${index}`, path: `C:/Models/model-${index}.gguf`, size_bytes: (2 + (index % 9)) * GB, favorite: false, available: true, missing: false, last_used: 10_000 - index,
			metadata: { architecture: 'llama', context_length: 8192, block_count: 32 }
		})), revision: 60, catalog_revision: 60
	},
	models: { data: [], stale: false }
});

for (const locale of ['he', 'en'] as const) {
	test(`the mark of the app stands on one line with the buttons of the screens, ${locale}`, async ({ page }) => {
		await openApp(page, 'chat', { locale });
		const mark = await middle(page.locator('.titlebar .brand-mark'));
		const button = await middle(page.locator('.rail .nav-item').first());
		expect(Math.abs(mark - button)).toBeLessThan(0.6);
	});
}

test.describe('the units of numbers', () => {
	const unitOf = (field: Locator) => field.locator('xpath=..').locator('.unit');

	for (const locale of ['he', 'en'] as const) {
		test(`stand inside the box, right after the number, and a press on them goes to the number, ${locale}`, async ({ page }) => {
			await openApp(page, 'settings/storage', { locale });
			const field = page.getByRole('textbox', { name: locale === 'he' ? 'מקום מקסימלי בגיגה-בייט' : 'Maximum space in gigabytes' });
			await expect(field).toHaveValue('16');
			const unit = unitOf(field);
			await expect(unit).toHaveText('GB');
			const places = async () => {
				const [number, word, box] = [(await field.boundingBox())!, (await unit.boundingBox())!, (await field.locator('xpath=..').boundingBox())!];
				const gap = locale === 'he' ? number.x - word.x - word.width : word.x - number.x - number.width;
				return { gap: Math.round(gap), inside: word.x >= box.x && word.x + word.width <= box.x + box.width, width: box.width, height: box.height };
			};
			const before = await places();
			expect(before.gap).toBe(5);
			expect(before.inside).toBe(true);
			// As tall as every other control in a row.
			expect(before.height).toBe(34);
			await unit.click();
			await expect(field).toBeFocused();
			await page.keyboard.press('Control+a');
			await page.keyboard.type('128');
			// The unit goes with the number, and the box keeps its size.
			expect(await places()).toEqual(before);
			await page.keyboard.press('Control+a');
			await page.keyboard.press('Backspace');
			await expect(unit).toHaveCount(0);
			await page.keyboard.press('Escape');
			expect(await axe(page)).toEqual([]);
		});
	}

	test('a percent is written as one number, and words that say a value have no unit', async ({ page }) => {
		await openApp(page, 'settings/chat', { level: 'developer' });
		const percent = page.locator('.unit', { hasText: '%' });
		await expect(percent).toHaveCount(1);
		const number = percent.locator('xpath=..').locator('input');
		expect((await percent.boundingBox())!.x).toBeGreaterThan((await number.boundingBox())!.x);
		await go(page, 'settings/engine');
		const reserve = page.getByPlaceholder(/אוטומטי/);
		await expect(reserve).toBeVisible();
		await expect(unitOf(reserve)).toHaveCount(0);
		await reserve.fill('3');
		await expect(unitOf(reserve)).toHaveText('GB');
	});
});

test('every check box has the look of the app, and a part of the rows is a line', async ({ page }) => {
	await openApp(page, 'models', { live: loaded });
	await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
	const box = page.getByRole('dialog').getByRole('checkbox').first();
	const look = () => box.evaluate((node) => {
		const style = getComputedStyle(node);
		return { own: style.appearance, width: style.width, color: style.backgroundColor, mark: getComputedStyle(node, '::before').scale, corner: style.borderRadius };
	});
	await box.setChecked(false);
	const off = await look();
	expect([off.own, off.width]).toEqual(['none', '18px']);
	await box.setChecked(true);
	const on = await look();
	expect(on.color).not.toBe(off.color);
	expect([off.mark, on.mark]).toEqual(['0', '1']);
	// The mark is in the picture too: the rules of the page let no image into a style.
	const picture = async () => (await box.screenshot()).toString('base64');
	const marked = await picture();
	const hide = await page.addStyleTag({ content: 'input[type="checkbox"]::before { visibility: hidden; }' });
	expect(await picture()).not.toBe(marked);
	await hide.evaluate((node) => (node as HTMLElement).remove());
	// A press with the keyboard shows a ring around it, with the corners of the box.
	await box.focus();
	await page.keyboard.press('Space');
	await expect(box).not.toBeChecked();
	expect(await box.evaluate((node) => [getComputedStyle(node).outlineStyle, getComputedStyle(node).borderRadius])).toEqual(['solid', off.corner]);
	expect(await axe(page)).toEqual([]);
});

test('no line crosses a side column when the other one scrolls, and a page with one column keeps its line', async ({ page }) => {
	await page.setViewportSize({ width: 1400, height: 700 });
	await openApp(page, 'server', { live: loaded });
	const line = () => page.locator('.page:visible > .page-top').first().evaluate((node) => getComputedStyle(node).boxShadow);
	await page.locator('.mcol:visible').evaluate((node) => (node.scrollTop = 200));
	await expect.poll(() => page.locator('.mcol:visible').evaluate((node) => node.scrollTop)).toBe(200);
	await page.waitForTimeout(200);
	expect(await line()).toBe('none');
	await go(page, 'models');
	await pushLive(page, manyModels(60));
	await expect(page.locator('.mrow').nth(20)).toBeAttached();
	await page.locator('.page-scroll:visible').evaluate((node) => (node.scrollTop = 200));
	await expect.poll(line).not.toBe('none');
});

test.describe('a list of models that scrolls under a pointer that stands still', () => {
	test.beforeEach(async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		await pushLive(page, manyModels(60));
		await go(page, 'models');
		await expect(page.locator('.mrow').nth(20)).toBeAttached();
	});

	test('shows no tips and marks no row, and both come with the next move', async ({ page }) => {
		const row = (await page.locator('.mrow').nth(4).boundingBox())!;
		const at = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
		await page.mouse.move(at.x, at.y);
		await page.evaluate(() => {
			const seen = { tips: 0, marked: 0, frames: 0 };
			Object.assign(window, { seen });
			const color = (node: Element) => getComputedStyle(node).backgroundColor;
			const plain = color([...document.querySelectorAll('.mrow')].find((node) => !node.matches(':hover'))!);
			let first = true;
			document.querySelector('.page-scroll')!.addEventListener('scroll', () => requestAnimationFrame(() => {
				// The first step finds the tip and the mark of the row the user stood on.
				if (first) return void (first = false);
				seen.frames++;
				seen.tips += document.querySelector('.tip:popover-open') ? 1 : 0;
				seen.marked += [...document.querySelectorAll('.mrow:hover')].some((node) => color(node) !== plain) ? 1 : 0;
			}));
		});
		for (let step = 0; step < 14; step++) {
			await page.mouse.wheel(0, 90);
			await page.waitForTimeout(40);
		}
		const seen = await page.evaluate(() => (window as unknown as { seen: { tips: number; marked: number; frames: number } }).seen);
		expect(seen.frames).toBeGreaterThan(5);
		expect([seen.tips, seen.marked]).toEqual([0, 0]);
		// Nothing opens by itself after the scroll either.
		await page.waitForTimeout(900);
		await expect(page.locator('.tip:popover-open')).toHaveCount(0);
		await page.mouse.move(at.x + 3, at.y);
		await expect(page.locator('.tip:popover-open')).toHaveCount(1);
	});

	test('shows the tip of what the pointer moved to, also when the scroll ends just after that', async ({ page }) => {
		const row = (await page.locator('.mrow').nth(4).boundingBox())!;
		await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
		// A few points, so the pointer is still on the same row.
		await page.locator('.page-scroll').evaluate((node) => node.scrollBy({ top: 6, behavior: 'instant' }));
		await expect(page.locator('.tip:popover-open')).toHaveCount(1);
		expect(await page.evaluate(() => document.querySelector('.page-scroll')!.scrollTop)).toBe(6);
	});

	test('keeps the rows it drew, so a way back builds nothing again', async ({ page }) => {
		const area = page.locator('.page-scroll:visible');
		await expect.poll(() => page.locator('.mrow').count(), { timeout: 15_000 }).toBe(60);
		await page.evaluate(() => {
			Object.assign(window, { built: 0 });
			new MutationObserver((list) => list.forEach((change) => change.addedNodes.forEach((node) => node instanceof Element && node.matches('.mrow') && (window as unknown as { built: number }).built++))).observe(document.querySelector('.model-list')!, { childList: true });
		});
		for (const part of [0.5, 1, 0.3, 0]) {
			await area.evaluate((node, to) => (node.scrollTop = to * node.scrollHeight), part);
			await page.waitForTimeout(120);
		}
		expect(await page.evaluate(() => (window as unknown as { built: number }).built)).toBe(0);
	});
});

test('the button of a chart that turns to a table moves nothing', async ({ page }) => {
	await openApp(page, 'activity', { level: 'advanced', live: loaded });
	const card = page.locator('.chart-card').first();
	const change = card.locator('.chart-top button').last();
	await remember(page);
	await change.click();
	await expect(change).toHaveText('הצגה כגרף');
	await expect(card.locator('tbody tr').first()).toBeVisible();
	// Only the words of the button itself are others.
	await expectStill(page, '.chart-top button');
});

// The button hides when its menu opens, so the row came under the pointer, and its tip took the Escape.
test('Escape closes the menu of a conversation, also when the pointer rests on its row', async ({ page }) => {
	await openApp(page, 'chat', { live: loaded });
	await go(page, `chat/${await store(page, 'שיחה', ['שאלה', 'תשובה'])}`);
	const menu = page.locator('.ctx').filter({ visible: true });
	for (const moves of [false, true]) {
		await page.mouse.move(600, 300);
		await menuOf(page, 'שיחה');
		await expect(menu).toHaveCount(1);
		const at = (await row(page, 'שיחה').boundingBox())!;
		if (moves) await page.mouse.move(at.x + at.width - 20, at.y + at.height / 2, { steps: 3 });
		await page.waitForTimeout(900);
		await expect(page.locator('.tip:popover-open')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(menu).toHaveCount(0);
	}
});
