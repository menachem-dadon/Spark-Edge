// The fixes of 1 January 2027: the mark over the rail and on its way there, the check boxes, the units inside their boxes, the line under a head, the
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

for (const locale of ['he', 'en'] as const) {
	test(`the page tells the window where its mark is, and hides it while the one of the start is on its way, ${locale}`, async ({ page }) => {
		await page.addInitScript(() => {
			const own = window as unknown as { sparkEdgeNative: boolean; sparkEdgeFrame: boolean; sent: string[]; chrome: { webview: { postMessage: (text: string) => void } } };
			own.sparkEdgeNative = own.sparkEdgeFrame = true;
			own.sent = [];
			own.chrome = { webview: { postMessage: (text) => void own.sent.push(text) } };
		});
		const sent = (start: string) => page.evaluate((start) => (window as unknown as { sent: string[] }).sent.filter((text) => text.startsWith(start)), start);
		const mark = page.locator('.titlebar .brand-mark');
		const place = async () => {
			const box = (await mark.boundingBox())!;
			return 'window:mark-at:' + [box.x, box.y, box.x + box.width, box.y + box.height].map(Math.round).join(',');
		};
		await openApp(page, 'chat', { locale });
		await expect.poll(async () => (await sent('window:mark-at:')).at(-1)).toBe(await place());
		// The window needs the place before it takes the cover away.
		await page.evaluate(() => dispatchEvent(new CustomEvent('spark-edge-visible', { detail: 'covered' })));
		await expect.poll(async () => (await sent('window:shown')).length).toBe(1);
		const order = await sent('window:');
		expect(order.findIndex((text) => text.startsWith('window:mark-at:'))).toBeLessThan(order.indexOf('window:shown'));
		await page.setViewportSize({ width: 900, height: 700 });
		await expect.poll(async () => (await sent('window:mark-at:')).at(-1)).toBe(await place());
		const before = await mark.boundingBox();
		await page.evaluate(() => (document.documentElement.dataset.markComes = ''));
		await expect(mark).toBeHidden();
		await page.evaluate(() => delete document.documentElement.dataset.markComes);
		await expect(mark).toBeVisible();
		expect(await mark.boundingBox()).toEqual(before);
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

// A model with its state, and the last speed that the engine told.
const QWEN = 'qwen3-30b-a3b';
const GEMMA = 'gemma-3-12b';
const engine = (id: string, status: Record<string, unknown>, last = 0, now: 'rests' | 'reads' | 'writes' = 'rests') => ({
	models: { data: [{ id, status }, { id: id === QWEN ? GEMMA : QWEN, status: { value: 'unloaded' } }], stale: false },
	metrics: {
		models: status.value === 'loaded' ? { [id]: { generating: now !== 'rests', writing: now === 'writes', tokens_per_second: last, prompt_tokens_per_second: 40, drive_bytes_per_second: 0, engine: true, paging: id === QWEN ? { enabled: true, process_rss_bytes: 8.2 * GB } : { enabled: false, process_rss_bytes: 7.1 * GB } } } : {},
		memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
	}
});
const loading = (part: number, left?: number) => ({ value: 'loading', load: part, progress: { stages: ['text_model'], current: 'text_model', value: part }, elapsed_s: 4, ...(left === undefined ? {} : { left_s: left }) });

test.describe('the strip at the bottom', () => {
	const slot = (page: Page, name: string) => page.locator(`.engine-strip [data-strip="${name}"]`);
	// The distance between two parts, along the line.
	const between = async (one: Locator, two: Locator) => {
		const [a, b] = [(await one.boundingBox())!, (await two.boundingBox())!];
		return Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width);
	};

	for (const locale of ['he', 'en'] as const) {
		test(`has no empty places: what is left of a load and the speed stand right after the model, ${locale}`, async ({ page }) => {
			await openApp(page, 'settings/general', { locale, level: 'advanced', live: engine(GEMMA, loading(0.45, 12)) });
			const name = slot(page, 'state').locator('b').first();
			await expect(slot(page, 'time')).toContainText('15');
			// The state and its percent are between the name and the time.
			expect(await between(name, slot(page, 'time'))).toBeLessThan(110);
			for (const now of ['writes', 'rests'] as const) {
				await pushLive(page, engine(GEMMA, { value: 'loaded' }, 14.2, now));
				await expect(slot(page, 'speed')).toContainText('14.2');
				expect(await between(name, slot(page, 'speed'))).toBeLessThan(90);
			}
		});

		test(`reads as one sentence while a model loads, also with one digit, ${locale}`, async ({ page }) => {
			await openApp(page, 'settings/general', { locale, live: engine(GEMMA, loading(0.03, 12)) });
			await expect(slot(page, 'state').locator('.text')).toHaveText(locale === 'he' ? /טוען 3%, עוד כ-15 שניות/ : /Loading 3%, about 15 seconds left/);
			// The comma stands right after the percent.
			const gap = await slot(page, 'state').evaluate((state) => {
				const box = (node: Node) => {
					const range = document.createRange();
					range.selectNodeContents(node);
					return range.getBoundingClientRect();
				};
				const [percent, time] = [box(state.querySelector('.fit')!.firstChild!), box(state.querySelector('[data-strip="time"]')!)];
				return Math.max(percent.left, time.left) - Math.min(percent.right, time.right);
			});
			expect(gap).toBeLessThan(2);
		});
	}

	test('shows the speed as long as a model is loaded: the average from before, a dash when there is none, then the last answer', async ({ page }) => {
		const measured = { id: GEMMA, display_name: 'Gemma 3 12B', path: 'C:/Models/gemma.gguf', size_bytes: 7 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: {}, speed: { tokens_per_second: 11.4, samples: 6, updated_ms: 1 } };
		await openApp(page, 'settings/general', { live: { ...engine(GEMMA, { value: 'loaded' }), library: { models: [{ ...measured, speed: undefined }], revision: 3, catalog_revision: 1 } } });
		const speed = slot(page, 'speed');
		await expect(speed).toHaveText('– טוקנים/שנ׳');
		await expect(speed).toHaveAttribute('data-tip', 'המהירות תופיע אחרי התשובה הראשונה');
		await pushLive(page, { library: { models: [measured], revision: 4, catalog_revision: 1 } });
		await expect(speed).toHaveText('11.4 טוקנים/שנ׳');
		await expect(speed).toHaveAttribute('data-tip', /הממוצעת/);
		await pushLive(page, engine(GEMMA, { value: 'loaded' }, 14.2, 'writes'));
		await expect(speed).toHaveText('14.2 טוקנים/שנ׳');
		await expect(speed).not.toHaveAttribute('data-tip');
		await pushLive(page, engine(GEMMA, { value: 'loaded' }, 14.2));
		await expect(speed).toHaveText('14.2 טוקנים/שנ׳');
		await expect(speed).toHaveAttribute('data-tip', 'המהירות בתשובה האחרונה');
		await pushLive(page, engine(GEMMA, { value: 'unloaded' }));
		await expect(speed).toHaveCount(0);
	});

	test('says where a model runs only when it reads from the SSD', async ({ page }) => {
		await openApp(page, 'settings/general', { live: engine(GEMMA, { value: 'loaded' }, 14.2, 'writes') });
		await expect(slot(page, 'speed')).toContainText('14.2');
		await expect(page.locator('.engine-strip')).not.toContainText('בזיכרון');
		await expect(slot(page, 'tier')).toHaveCount(0);
		await pushLive(page, engine(QWEN, { value: 'loaded' }, 6.8, 'writes'));
		await expect(slot(page, 'tier')).toHaveText('דרך SSD');
	});
});

test.describe('a load in the button of the model', () => {
	const head = (page: Page) => page.locator('.chat-head .model-actions');
	const bar = (page: Page) => head(page).getByRole('progressbar');
	// The part of the button that has the color, in percent.
	const filled = (page: Page) =>
		bar(page).locator('.fill').evaluate((fill) => {
			const [part, whole] = [fill.getBoundingClientRect(), fill.parentElement!.getBoundingClientRect()];
			return Math.round(((Math.min(part.right, whole.right) - whole.left) / whole.width) * 100);
		});

	for (const theme of ['light', 'dark'] as const) {
		for (const locale of ['he', 'en'] as const) {
			test(`fills it from the left with the percent in one place, and the name does not move, ${theme}, ${locale}`, async ({ page }) => {
				await openApp(page, 'chat', { theme, locale, live: engine(GEMMA, { value: 'unloaded' }) });
				await expect(bar(page)).toHaveCount(0);
				const places = () => head(page).evaluate((frame) => ['bdi', '.face', '.eject'].map((part) => frame.querySelector(part)!.getBoundingClientRect().x));
				const percent = head(page).locator('.chip-part');
				let first: unknown;
				for (const part of [0, 0.45, 0.97]) {
					await pushLive(page, engine(GEMMA, loading(part, 9)));
					await expect(percent).toHaveText(`${Math.round(part * 100)}%`);
					await expect(bar(page)).toHaveAttribute('aria-valuenow', String(Math.round(part * 100)));
					await expect.poll(() => filled(page)).toBe(Math.round(part * 100));
					const box = (await percent.boundingBox())!;
					const now = [await places(), Math.round(box.x + box.width)];
					first ??= now;
					expect(now).toEqual(first);
					// The words are readable over the color.
					expect(await axe(page)).toEqual([]);
				}
				const before = await places();
				await pushLive(page, engine(GEMMA, { value: 'loaded' }));
				await expect(bar(page)).toHaveCount(0);
				await expect(percent).toHaveCount(0);
				expect(await places()).toEqual(before);
			});
		}
	}

	test('starts again from nothing for another model, and goes when the load stops or fails', async ({ page }) => {
		await openApp(page, 'chat', { live: engine(GEMMA, loading(0.8)) });
		await expect.poll(() => filled(page)).toBe(80);
		await pushLive(page, engine(QWEN, loading(0.02)));
		await expect(bar(page)).toHaveAccessibleName('טעינת Qwen3 30B A3B');
		expect(await filled(page)).toBeLessThan(5);
		await pushLive(page, engine(QWEN, { value: 'unloaded', failed: true }));
		await expect(bar(page)).toHaveCount(0);
		await expect(page.locator('.model-chip')).toHaveText('אין מודל טעון');
		await pushLive(page, engine(GEMMA, loading(0.3)));
		await expect.poll(() => filled(page)).toBe(30);
		await head(page).getByRole('button', { name: 'עצירת הטעינה של Gemma 3 12B' }).click();
		await expect(bar(page)).toHaveCount(0);
	});

	test('the list opens in the middle of a load, and after a reload of the page the color is where it was', async ({ page }) => {
		await openApp(page, 'chat', { live: engine(GEMMA, loading(0.6)) });
		await page.locator('.model-chip').click();
		await expect(page.locator('.menu-item').first()).toBeVisible();
		await page.keyboard.press('Escape');
		await page.reload();
		await expect(page.locator('.chip-part')).toHaveText('60%');
		await expect.poll(() => filled(page)).toBe(60);
	});

	test('the small window of a quick question has it too', async ({ page }) => {
		await openApp(page, 'chat', { live: engine(GEMMA, loading(0.5)) });
		await page.goto('/#/quick');
		await expect(page.locator('.quick .chip-part')).toHaveText('50%');
		await expect.poll(() => page.locator('.quick .fill').evaluate((fill) => Math.round(((fill.getBoundingClientRect().right - fill.parentElement!.getBoundingClientRect().left) / fill.parentElement!.clientWidth) * 100))).toBe(50);
	});

	test('with less motion the color jumps to its place', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await openApp(page, 'chat', { live: engine(GEMMA, loading(0.1)) });
		await expect(page.locator('.chip-part')).toHaveText('10%');
		await expect(bar(page).locator('.fill')).toHaveCSS('transition-property', 'none');
	});
});
