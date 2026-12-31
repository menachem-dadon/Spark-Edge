// Wave UI-20, the structure and the small faults: names that keep their start, one name for each screen, the send button in reach,
// and screens that open where the user left them.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, moreSettings, openApp, pushLive } from './helpers';
import { expectStill, moved, remember } from './still';
import { composer, loaded, menuOf, row, store } from './ui11-helpers';

const ENGLISH = 'Compare three laptops for work, school and travel this year, with prices and links';
const head = (page: Page) => page.locator('.chat-head');
const tip = (page: Page) => page.locator('.tip:popover-open');

// The side of the box where the first letter of a name stands, and whether the box shows it.
const start = (page: Page, selector: string) =>
	page.locator(selector).evaluate((name) => {
		const range = document.createRange();
		const text = document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!;
		range.setStart(text, 0);
		range.setEnd(text, 1);
		const letter = range.getBoundingClientRect();
		const box = name.getBoundingClientRect();
		return { cut: name.scrollWidth > name.clientWidth, seen: letter.left >= box.left - 1 && letter.right <= box.right + 1 };
	});

test.describe('the title bar', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`has the mark of the app and no words beside it, ${locale}`, async ({ page }) => {
			await openApp(page, 'chat', { locale, live: loaded });
			await go(page, `chat/${await store(page, 'Talk', ['q', 'a'])}`);
			await expect(page).toHaveTitle(/Talk - Spark Edge$/);
			await expect(page.locator('.tb-start')).toHaveText('');
			const box = (await page.locator('.titlebar .brand-mark').boundingBox())!;
			expect(box.width).toBe(24);
		});
	}
});

test.describe('names of conversations', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`a long English name is cut at its end, ${locale}`, async ({ page }) => {
			await openApp(page, 'chat', { locale, live: loaded });
			const id = await store(page, ENGLISH, ['q', 'a']);
			await go(page, `chat/${id}`);
			const inList = `[data-conv="${id}"] .t > bdi`;
			await expect(page.locator(inList)).toBeVisible();
			expect(await start(page, inList)).toEqual({ cut: true, seen: true });
			await page.setViewportSize({ width: 900, height: 700 });
			await expect.poll(() => start(page, '.chat-title > bdi')).toEqual({ cut: true, seen: true });
		});
	}

	test('the button of a row does not cover its name', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		const id = await store(page, ENGLISH, ['q', 'a']);
		await row(page, ENGLISH).hover();
		const name = (await page.locator(`[data-conv="${id}"] .t > bdi`).boundingBox())!;
		const more = (await row(page, ENGLISH).locator('.more').boundingBox())!;
		expect(more.x + more.width <= name.x || more.x >= name.x + name.width).toBe(true);
	});

	test('a name that is cut stands whole over the time in the tip of its row, and a short one does not come twice', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await store(page, 'קצרה', ['q', 'a']);
		await store(page, ENGLISH, ['q', 'a']);
		await row(page, ENGLISH).hover();
		await expect(tip(page).locator('.whole')).toHaveText(ENGLISH);
		await expect(tip(page)).toContainText('היום');
		await row(page, 'קצרה').hover();
		await expect(tip(page)).toContainText('היום');
		await expect(tip(page).locator('.whole')).toHaveCount(0);
		await expect(tip(page)).not.toContainText('קצרה');
	});

	test('with the list closed a new name is written in the head, and nothing goes to the message box', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await go(page, `chat/${await store(page, 'שם ישן', ['q', 'a'])}`);
		await expect(page.locator('.msg-ai')).toBeVisible();
		await head(page).locator('[data-toggle="list"]').click();
		await expect(page.locator('.chat')).toHaveClass(/list-closed/);
		await remember(page);
		const rename = async () => {
			await head(page).locator('[data-action="more"]').click();
			await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
			await expect(page.getByRole('textbox', { name: 'שם חדש לשיחה' })).toBeFocused();
		};
		await rename();
		await expectStill(page, '.chat-title');
		await page.keyboard.type('שם חדש');
		await expect(composer(page)).toHaveValue('');
		await page.keyboard.press('Enter');
		await expect(page.locator('.chat-title')).toHaveText('שם חדש');
		await expect(head(page).locator('[data-action="more"]')).toBeFocused();
		await expect(page.locator('.msg-user')).toHaveCount(1);

		// Esc leaves the name, and a press beside it saves.
		await rename();
		await page.keyboard.type('לא');
		await page.keyboard.press('Escape');
		await expect(page.locator('.chat-title')).toHaveText('שם חדש');
		await rename();
		await page.keyboard.type('שלישי');
		await page.locator('.msg-ai').click();
		await expect(page.locator('.chat-title')).toHaveText('שלישי');
		await head(page).locator('[data-toggle="list"]').click();
		await expect(row(page, 'שלישי')).toBeVisible();
	});

	test('with the list open the name is still written in its row', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await go(page, `chat/${await store(page, 'שיחה', ['q', 'a'])}`);
		await expect(row(page, 'שיחה')).toBeVisible();
		await head(page).locator('[data-action="more"]').click();
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		await expect(page.locator('.conv-row .conv-rename')).toBeFocused();
		await expect(page.locator('.chat-title')).toHaveText('שיחה');
		await page.keyboard.press('Escape');
		await expect(page.locator('[data-conv]').first()).toBeFocused();
		// A row that the search of the list or a menu opened has it too.
		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		await expect(page.locator('.conv-row .conv-rename')).toBeFocused();
	});
});

test.describe('the prompt library and the recycle bin', () => {
	for (const width of [1400, 820]) {
		test(`one name in the head, only their own button, and nothing left of them after, ${width}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			await openApp(page, 'chat/bin', { live: loaded });
			await expect(page.getByRole('heading', { name: 'הסל ריק' })).toBeVisible();
			await expect(page.locator('h1:visible')).toHaveText('סל המחזור');
			// The list of conversations names it too, as the link that leads here.
			await expect(page.locator('.chat-main, .chat-head').getByText('סל המחזור', { exact: true })).toHaveCount(1);
			await expect(head(page).getByRole('button', { name: 'ריקון הסל' })).toHaveCount(0);
			await page.request.delete(`/api/conversations/${await store(page, ENGLISH, ['q', 'a'])}`);
			await expect(head(page).getByRole('button', { name: 'ריקון הסל' })).toBeVisible();
			expect(await axe(page)).toEqual([]);

			await go(page, 'chat/prompts');
			await expect(page.locator('h1:visible')).toHaveText('ספריית הנחיות');
			await expect(page.locator('[data-prompt]').first()).toBeVisible();
			await expect(head(page).locator('.btn')).toHaveText(['הנחיה חדשה']);
			await expect(head(page).locator('.ask')).toHaveCount(1);
			expect(await axe(page)).toEqual([]);

			await head(page).getByRole('link', { name: 'חזרה' }).click();
			await expect(composer(page)).toBeVisible();
			await expect(head(page).locator('.place-parts')).toHaveCount(0);
			await expect(head(page).locator('[data-toggle="inspector"]')).toBeEnabled();
		});
	}

	test('the question before the bin is emptied moves nothing', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		for (const name of ['ראשונה', 'שנייה']) await page.request.delete(`/api/conversations/${await store(page, name, ['q', 'a'])}`);
		await go(page, 'chat/bin');
		await expect(page.locator('.page .rows li')).toHaveCount(2);
		await remember(page);
		await head(page).getByRole('button', { name: 'ריקון הסל' }).click();
		await expect(page.getByRole('alertdialog')).toBeVisible();
		await expectStill(page);
	});
});

test.describe('the settings over the conversation', () => {
	for (const width of [1100, 900, 720]) {
		test(`leave the message box in reach, and one press sends, ${width}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 760 });
			await openApp(page, 'chat', { level: 'advanced', live: loaded });
			await go(page, `chat/${await store(page, 'שיחה', ['q', 'a'])}`);
			await expect(page.locator('.msg-ai')).toBeVisible();
			await composer(page).fill('שאלה');
			await head(page).locator('[data-toggle="inspector"]').click();
			await expect(page.locator('.inspector')).toBeFocused();
			const panel = (await page.locator('.inspector').boundingBox())!;
			const box = (await page.locator('.composer').boundingBox())!;
			expect(box.x).toBeGreaterThanOrEqual(panel.x + panel.width);
			// Every button of the box is inside it.
			for (const part of await page.locator('.composer-row > :visible').all()) {
				const at = (await part.boundingBox())!;
				expect(at.x).toBeGreaterThanOrEqual(box.x);
				expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
			}
			expect(await axe(page)).toEqual([]);
			await page.locator('.send-btn').click();
			await expect(page.locator('.msg-user')).toHaveCount(2);
			await expect(page.locator('.chat')).not.toHaveClass(/insp-closed/);

			// Esc from the box closes the settings, when nothing is written.
			await expect(page.locator('.send-btn')).not.toHaveClass(/stop/);
			await composer(page).click();
			await page.keyboard.press('Escape');
			await expect(page.locator('.chat')).toHaveClass(/insp-closed/);
			await expect(composer(page)).toBeFocused();

			// A press on the conversation closes them too.
			await head(page).locator('[data-toggle="inspector"]').click();
			await page.mouse.click(panel.x + panel.width + 20, panel.y + 60);
			await expect(page.locator('.chat')).toHaveClass(/insp-closed/);
		});
	}
});

test.describe('settings', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`in a narrow window the chosen topic is in sight, and a fade shows that there are more, ${locale}`, async ({ page }) => {
			await page.setViewportSize({ width: 720, height: 700 });
			await openApp(page, 'settings/about', { locale });
			const topics = page.locator('.snav .topics');
			const inside = (name: string) =>
				topics.evaluate((box, name) => {
					const item = [...box.querySelectorAll('.snav-item')].find((part) => part.textContent?.trim() === name)!.getBoundingClientRect();
					const area = box.getBoundingClientRect();
					return item.left >= area.left - 1 && item.right <= area.right + 1;
				}, name);
			const about = locale === 'he' ? 'אודות' : 'About';
			const general = locale === 'he' ? 'כללי' : 'General';
			await expect.poll(() => inside(about)).toBe(true);
			await expect(topics).toHaveClass(/more-start/);
			await expect(topics).not.toHaveClass(/more-end/);
			await topics.evaluate((box) => box.scrollTo({ left: 0 }));
			await expect(topics).toHaveClass(/more-end/);
			await topics.getByRole('link', { name: general }).click();
			await expect.poll(() => inside(general)).toBe(true);
			await expect(topics).not.toHaveClass(/more-start/);
			expect(await axe(page)).toEqual([]);
			await page.setViewportSize({ width: 1300, height: 700 });
			await expect(topics).not.toHaveClass(/more-end/);
		});
	}

	test('open on the last topic, and General has an address of its own', async ({ page }) => {
		await openApp(page, 'settings');
		await expect(page.locator('[data-panel="general"]')).toBeVisible();
		await page.getByRole('link', { name: 'מודלים ואחסון', exact: true }).click();
		await expect(page.locator('[data-panel="storage"]')).toBeVisible();
		await page.locator('.rail').getByRole('link', { name: 'מודלים' }).click();
		await expect(page.locator('#models-panel')).toBeVisible();
		await page.locator('.rail').getByRole('link', { name: 'הגדרות' }).click();
		await expect(page.locator('[data-panel="storage"]')).toBeVisible();
		await go(page, 'settings/general');
		await expect(page.locator('[data-panel="general"]')).toBeVisible();
	});
});

test.describe('small faults', () => {
	test('the search does not open over a window that waits for an answer', async ({ page }) => {
		await openApp(page, 'models', { live: loaded });
		await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
		const window = page.getByRole('dialog');
		await expect(window).toHaveCount(1);
		await page.keyboard.press('Control+k');
		await page.locator('.cmd-trigger').click();
		await page.waitForTimeout(250);
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveCount(0);
		await expect(window).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(window).toHaveCount(0);
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toBeFocused();
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveCount(0);
	});

	test('the button of the versions stays in its place, so a second press closes them', async ({ page }) => {
		await openApp(page, 'discover', { live: loaded });
		const card = page.locator('.result').first();
		const versions = card.locator('.versions');
		await expect(versions).toBeVisible();
		const before = await versions.boundingBox();
		await versions.click();
		await expect(card.locator('.versions-table')).toBeVisible();
		expect(await versions.boundingBox()).toEqual(before);
		await expect(card.locator('.download:visible')).toHaveCount(1);
		await page.mouse.click(before!.x + 6, before!.y + before!.height / 2);
		await expect(card.locator('.versions-table')).toHaveCount(0);
	});

	test('the words of a comparison before the question are one sentence', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await head(page).locator('[data-action="compare"]').click();
		const words = page.locator('.no-answer').first();
		await expect(words).toContainText('כאן תופיע');
		expect((await words.boundingBox())!.height).toBeLessThan(60);
		await expect(words).toHaveCSS('display', 'block');
	});

	test('a chart with nothing measured has no line', async ({ page }) => {
		await openApp(page, 'activity', { level: 'advanced', live: loaded });
		await expect(page.locator('.chart-wrap .empty').first()).toBeVisible();
		await expect(page.locator('.chart-wrap .grid-line')).toHaveCount(0);
	});

	for (const width of [1400, 1700, 1100]) {
		test(`the cards of the server start on the line of its name, ${width}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			await openApp(page, 'server', { level: 'advanced', live: loaded });
			await expect(page.locator('.hero-status')).toBeVisible();
			const edge = (selector: string) => page.locator(selector).first().evaluate((node) => node.getBoundingClientRect().right);
			expect(Math.abs((await edge('.page-title')) - (await edge('.mcol > .card')))).toBeLessThan(0.6);
		});
	}

	test('the download buttons of the dictation models are as wide', async ({ page }) => {
		await openApp(page, 'models', { live: loaded });
		await page.getByRole('radio', { name: /הכתבה/ }).or(page.getByRole('button', { name: /הכתבה/ })).first().click();
		const buttons = page.locator('[data-dictation] .btn-primary');
		await expect(buttons.first()).toBeVisible();
		const widths = await buttons.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().width));
		expect(new Set(widths).size).toBe(1);
	});
});

// Thirty models, so the list is longer than the window.
const GB = 1024 ** 3;
const many = Array.from({ length: 30 }, (_, index) => ({
	id: `m${index}`, display_name: `Model ${String(index).padStart(2, '0')}`, path: `C:/Models/model-${index}.gguf`, size_bytes: 2 * GB, favorite: index % 2 === 0, available: true, missing: false, draft_only: false, last_used: 1000 - index, added_ms: 5000 + index,
	metadata: { supports_tools: true }
}));
const library = { library: { models: many, revision: 3, catalog_revision: 1 }, models: { data: many.map(({ id }) => ({ id, status: { value: 'unloaded' } })), stale: false } };

test.describe('the library', () => {
	const kinds = (page: Page) => page.locator('.kinds');

	test('the categories do not look like the tabs over them, and the search stands beside them', async ({ page }) => {
		await openApp(page, 'models', { live: loaded });
		const chosen = kinds(page).locator('[aria-pressed="true"]');
		await expect(chosen).toContainText('שפה');
		await expect(chosen).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		expect(await chosen.evaluate((node) => getComputedStyle(node).boxShadow)).toContain('inset');
		await expect(page.locator('[role="tab"][aria-selected="true"]')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
		await expect(kinds(page).getByRole('textbox', { name: 'חיפוש מודל' })).toBeVisible();
		expect(await axe(page)).toEqual([]);
	});

	for (const width of [1400, 820, 720]) {
		test(`another category moves nothing over the list, ${width}`, async ({ page }) => {
			await page.setViewportSize({ width, height: 800 });
			await openApp(page, 'models', { live: loaded });
			await expect(page.locator('#models-panel [data-model]').first()).toBeVisible();
			await remember(page);
			const inside = '.page-scroll .page-inner, #models-panel, .toolbar, .model-list, .kinds .count, .seg-ghost';
			for (const name of [/הטמעה/, /הכתבה/, /שפה/]) {
				await kinds(page).getByRole('button', { name }).click();
				await expect(kinds(page).locator('[aria-pressed="true"]')).toHaveText(name);
				await page.waitForTimeout(200);
				await expectStill(page, inside);
			}
		});
	}

	test('opens as it was left: the place, the search and the filter', async ({ page }) => {
		await openApp(page, 'models', { live: library });
		const list = page.locator('.page-scroll');
		const model = page.locator('[data-model="m20"]');
		await list.evaluate((node) => (node.scrollTop = 1200));
		await expect(model).toBeVisible();
		await model.scrollIntoViewIfNeeded();
		await page.waitForTimeout(200);
		const place = (await model.boundingBox())!.y;
		await model.getByRole('link').click();
		await expect(page.locator('.mhead h1')).toContainText('Model 20');
		await page.locator('.mhead').getByRole('link', { name: 'חזרה למודלים' }).click();
		await expect(model).toBeInViewport();
		await expect.poll(async () => Math.abs((await model.boundingBox())!.y - place)).toBeLessThan(2);
		// The keyboard goes on from the model too.
		await expect(model.getByRole('link')).toBeFocused();

		const search = kinds(page).getByRole('textbox', { name: 'חיפוש מודל' });
		await search.fill('Model 1');
		await page.getByRole('button', { name: 'מועדפים' }).click();
		await expect(page.locator('[data-model]')).toHaveCount(5);
		await go(page, 'server');
		await expect(page.locator('.hero-status')).toBeVisible();
		await go(page, 'models');
		await expect(search).toHaveValue('Model 1');
		await expect(page.getByRole('button', { name: 'מועדפים' })).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('[data-model]')).toHaveCount(5);
		// Discover is another screen of the same area, and it leaves the search alone.
		await go(page, 'discover');
		await expect(page.locator('h1:visible')).toBeVisible();
		await go(page, 'models');
		await expect(search).toHaveValue('Model 1');
	});
});

test.describe('the page of a model', () => {
	const ID = 'gemma-3-12b';
	const able = {
		library: {
			models: [
				{ id: ID, display_name: 'Gemma 3 12B', path: 'C:/Models/gemma-3-12b-it-Q4_K_M.gguf', size_bytes: 7.3 * GB, favorite: false, available: true, missing: false, draft_only: false, mmproj: 'C:/Models/mmproj.gguf', projector: { vision: true, audio: false }, metadata: { architecture: 'gemma3', supports_tools: true, supports_reasoning: true, context_length: 131072, quant: 'Q4_K_M' } }
			],
			revision: 5,
			catalog_revision: 5
		}
	};
	const at = (status: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ models: { data: [{ id: ID, status, ...more }], stale: false } });
	const progress = { stages: ['text_model', 'mmproj_model'], current: 'text_model', value: 0.42 };
	const states: [string, Record<string, unknown>][] = [
		['loading', at({ value: 'loading', load: 0, progress: { ...progress, value: 0 } })],
		['on its way', at({ value: 'loading', load: 0.42, progress, elapsed_s: 9, left_s: 20 })],
		['loaded', at({ value: 'loaded' })],
		['unloaded', at({ value: 'unloaded' })],
		['failed', at({ value: 'unloaded', failed: true, exit_code: 1 }, { sparkmoe: { failure: { code: 'memory', detail: '', text: 'load failed', lines: ['error'], exit_code: 1, at_ms: 1 } } })]
	];

	for (const locale of ['he', 'en'] as const) {
		for (const width of [1400, 1110, 820, 720]) {
			test(`a load, its end and a failure keep every card and all that is under them in place, ${locale}, ${width}`, async ({ page }) => {
				await page.setViewportSize({ width, height: 900 });
				await openApp(page, `models/${ID}`, { locale, level: 'advanced', live: { ...able, ...at({ value: 'unloaded' }) } });
				await expect(page.locator('.sgroup').first()).toBeVisible();
				await page.waitForTimeout(400);
				await remember(page);
				for (const [name, topics] of states) {
					await pushLive(page, topics);
					await expect(page.locator('.mhead .pill')).toHaveClass(name === 'loaded' ? /pill-live/ : name === 'unloaded' ? /pill-off/ : name === 'failed' ? /pill-miss/ : /pill-info/);
					await page.waitForTimeout(150);
					// Inside the card of the state, the two cards beside it and the strip the words change. The cards themselves stay.
					expect((await moved(page, '.state-card > *, .fit-card > *, .engine-strip, .mhead .pill, .mini .mem')).map((line) => `${name}: ${line}`)).toEqual([]);
				}
			});
		}
	}

	test('says what the model can do, also when it is not loaded, in words that are known', async ({ page }) => {
		await openApp(page, `models/${ID}`, { live: { ...able, ...at({ value: 'unloaded' }) } });
		const card = page.locator('[data-abilities]');
		await expect(card.locator('h3')).toContainText('יכולות המודל');
		await expect(card).toContainText('גם כשהוא לא טעון');
		await expect(card.locator('[data-can] b')).toHaveText(['ראייה', 'כלים', 'חשיבה']);
		for (const [name, value] of [['אורך הקשר מרבי', '128K'], ['כימות', 'Q4_K_M'], ['גודל הקובץ', '7.3GB']] as const) await expect(card.locator('.kv > div').filter({ hasText: name })).toContainText(value);
		await expect(page.locator('main')).not.toContainText('זוכר בשיחה');
		expect(await axe(page)).toEqual([]);
	});

	test('one button loads, stops and unloads, in one place', async ({ page }) => {
		await openApp(page, `models/${ID}`, { live: { ...able, ...at({ value: 'unloaded' }) } });
		const button = page.locator('.state-card .load-btn');
		const box = await button.boundingBox();
		await expect(button).toHaveAccessibleName('טעינה');
		await pushLive(page, states[1]![1]);
		await expect(button).toHaveAccessibleName('עצירה');
		expect(await button.boundingBox()).toEqual(box);
		const stop = page.waitForRequest((request) => request.method() === 'POST' && /unload|stop/.test(request.url()));
		await button.click();
		await stop;
		await expect(button).toHaveAccessibleName('טעינה');
		await pushLive(page, states[2]![1]);
		await expect(button).toHaveAccessibleName('פריקה');
		expect(await button.boundingBox()).toEqual(box);
	});

	test('two fast presses unload once, and the button turns with the answer and not with the next event', async ({ page }) => {
		await openApp(page, `models/${ID}`, { level: 'advanced', live: { ...able, ...at({ value: 'loaded' }) } });
		const asked: string[] = [];
		await page.route('**/models/unload', async (route) => {
			asked.push(route.request().url());
			await new Promise((next) => setTimeout(next, 300));
			// No live event comes after it.
			await route.fulfill({ json: { success: true } });
		});
		const button = page.locator('.state-card .load-btn');
		await expect(button).toHaveAccessibleName('פריקה');
		await button.dblclick();
		await expect(button).toHaveAccessibleName('טעינה');
		// And no error.
		await expect(page.locator('.toast')).toHaveCount(0);
		expect(asked).toHaveLength(1);
	});

	test('the advanced settings are folded, open down, stay in sight by name, and keep what was written', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await openApp(page, `models/${ID}`, { level: 'advanced', live: { ...able, ...at({ value: 'unloaded' }) } });
		const fold = page.locator('[data-folded="model-page"]');
		const button = fold.getByRole('button', { name: /^הגדרות מתקדמות/ });
		const rows = fold.locator('.srow');
		await expect(button).toHaveAttribute('aria-expanded', 'false');
		await expect(rows).toHaveCount(0);
		// The two settings that people change stay out of it.
		await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toBeVisible();
		await expect(page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' })).toBeVisible();
		await button.scrollIntoViewIfNeeded();
		await remember(page);
		await button.click();
		await expect(rows.first()).toBeVisible();
		await expectStill(page, '.page-scroll > .page-inner, .folded, .folded > .line svg');
		expect(await axe(page)).toEqual([]);

		const scroller = page.locator('.page-scroll');
		await scroller.evaluate((node) => (node.scrollTop = node.scrollHeight));
		const top = (await scroller.boundingBox())!.y;
		await expect.poll(async () => Math.abs((await button.boundingBox())!.y - top)).toBeLessThan(2);
		// It closes under the press, and the page does not jump.
		const before = await button.boundingBox();
		await button.click();
		await expect(rows.first()).toBeHidden();
		expect((await button.boundingBox())!.y).toBeCloseTo(before!.y, 0);
		await button.click();
		await expect(rows.first()).toBeVisible();
		// It is open as it was left.
		await go(page, 'server');
		await go(page, `models/${ID}`);
		await expect(button).toHaveAttribute('aria-expanded', 'true');
	});

	for (const locale of ['he', 'en'] as const) {
		test(`the memory beside the advanced settings reads as a sentence, ${locale}`, async ({ page }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			await openApp(page, `models/${ID}`, { locale, level: 'advanced', live: { ...able, ...at({ value: 'unloaded' }) } });
			const words = page.locator('[data-folded="model-page"] .mini > span');
			await expect(words).toHaveText(/GB (מתוך|of) .*GB$/);
			// Where each word is drawn, in the order that it is read.
			const places = await words.evaluate((node) => {
				const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
				const found: number[] = [];
				for (let part = walk.nextNode(); part; part = walk.nextNode()) {
					for (const word of (part.textContent ?? '').matchAll(/[\d.]+(?=GB)|GB|מתוך|\bof\b/g)) {
						const range = document.createRange();
						range.setStart(part, word.index);
						range.setEnd(part, word.index + word[0].length);
						found.push(range.getBoundingClientRect().left);
					}
				}
				return found;
			});
			expect(places).toHaveLength(5);
			const [used, unit, middle, all, last] = places as [number, number, number, number, number];
			// A number and its unit go from left to right in both languages.
			expect(used).toBeLessThan(unit);
			expect(all).toBeLessThan(last);
			if (locale === 'he') expect(last < middle && middle < used).toBe(true);
			else expect(unit < middle && middle < all).toBe(true);
		});
	}

	test('a changed setting inside the folded part shows on its line', async ({ page }) => {
		await openApp(page, `models/${ID}`, { level: 'advanced', live: { ...able, ...at({ value: 'unloaded' }) } });
		const mark = page.locator('.folded').getByText('יש כאן הגדרות ששונו');
		await expect(page.locator('.folded .name')).toBeVisible();
		await expect(mark).toHaveCount(0);
		const state = await (await page.request.get(`/api/model-profile?model=${ID}`)).json();
		await page.request.post('/api/model-profile', { data: { model: ID, profile: { gpu_layers: 7 }, revision: state.revision } });
		await page.reload();
		await expect(mark).toBeVisible();
	});

	test('every action of the page is in its menu', async ({ page }) => {
		await openApp(page, `models/${ID}`, { live: { ...able, ...at({ value: 'loaded' }) } });
		await page.locator('.head-actions').getByRole('button', { name: 'עוד' }).click();
		await expect(page.getByRole('menuitem')).toHaveText(['טעינה מחדש', 'חזרה לברירות המחדל', 'שינוי השם שמוצג', 'חיפוש רכיבים מחדש', 'הצגה בתיקייה', 'הסרה מהספרייה', 'מחיקה לצמיתות מהמחשב']);
		await page.getByRole('menuitem', { name: 'שינוי השם שמוצג' }).click();
		const field = page.getByRole('textbox', { name: /שם/ });
		await expect(field).toBeFocused();
		await field.fill('My Gemma');
		await page.keyboard.press('Enter');
		await expect(page.locator('.mhead h1')).toContainText('My Gemma');
	});
});

test('a model that compares texts has no depth of thinking', async ({ page }) => {
	const compares = { id: 'embed', display_name: 'Embed Small', path: 'C:/Models/embed-small-Q8_0.gguf', size_bytes: 0.3 * GB, favorite: false, available: true, missing: false, draft_only: false, purpose: 'embedding', metadata: {} };
	await openApp(page, 'models/embed', { level: 'advanced', live: { library: { models: [compares], revision: 5, catalog_revision: 5 }, models: { data: [{ id: 'embed', status: { value: 'unloaded' } }], stale: false } } });
	await expect(page.locator('main')).toContainText('אורך הקשר');
	await moreSettings(page);
	await expect(page.locator('main')).not.toContainText('עומק חשיבה');
});

test.describe('the maximize button', () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			const own = window as unknown as { sparkEdgeNative: boolean; sparkEdgeFrame: boolean; sent: string[]; chrome: { webview: { postMessage: (text: string) => void } } };
			own.sparkEdgeNative = own.sparkEdgeFrame = true;
			own.sent = [];
			own.chrome = { webview: { postMessage: (text) => void own.sent.push(text) } };
		});
	});
	const told = (page: Page) => page.evaluate(() => (window as unknown as { sent: string[] }).sent.filter((text) => text.startsWith('window:maximize-at:')).at(-1));
	const place = (page: Page) =>
		page.locator('.cap-btn.maximize').evaluate((node) => {
			const { left, top, right, bottom } = node.getBoundingClientRect();
			return `window:maximize-at:${[left, top, right, bottom].map((edge) => Math.round(edge * devicePixelRatio)).join(',')}`;
		});

	for (const locale of ['he', 'en'] as const) {
		test(`the window always knows where it is, ${locale}`, async ({ page }) => {
			await openApp(page, 'chat', { locale });
			const at: string[] = [];
			for (const width of [1280, 760, 1500]) {
				await page.setViewportSize({ width, height: 700 });
				await expect.poll(() => told(page)).toBe(await place(page));
				at.push((await told(page))!);
			}
			// In Hebrew the buttons stand on the left, so a wider window does not move them.
			expect(new Set(at).size).toBe(locale === 'he' ? 1 : 3);
		});
	}

	test('it looks as any button under the mouse when the window says that the mouse is there', async ({ page }) => {
		await openApp(page, 'chat');
		const buttons = page.locator('.cap-btn');
		const color = (index: number) => buttons.nth(index).evaluate((node) => getComputedStyle(node).backgroundColor);
		const quiet = await color(1);
		await buttons.first().hover();
		const lit = await color(0);
		await page.mouse.move(600, 400);
		expect(lit).not.toBe(quiet);
		await page.evaluate(() => (document.documentElement.dataset.maximizeHover = 'true'));
		expect([await color(0), await color(1), await color(2)]).toEqual([quiet, lit, quiet]);
		await page.evaluate(() => delete document.documentElement.dataset.maximizeHover);
		expect(await color(1)).toBe(quiet);
		// The keyboard and a screen reader reach the button of the page.
		await buttons.nth(1).focus();
		await page.keyboard.press('Enter');
		expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent.at(-1))).toBe('window:toggle-maximize');
	});
});
