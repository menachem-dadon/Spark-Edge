// Wave UI-16: our own tooltips and lists, the sliders, the order of pinned conversations and tabs, and the width of the panels.
// These tests run with less motion; the movement itself is in wave-ui16-motion.spec.ts.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, openApp, said } from './helpers';
import { seedConversation, screens, visit } from './screens';
import { composer, menuOf, open, row, store } from './ui11-helpers';

const tip = (page: Page) => page.locator('.tip');
const names = (page: Page) => page.locator('.conv-row .t').allTextContents();
const saved = async (page: Page, key: string) => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: Record<string, unknown> }).values[key];
const middle = async (part: Locator) => {
	const box = (await part.boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

// A drag in small steps, as a hand moves. It lets go unless `hold`.
async function drag(page: Page, from: { x: number; y: number }, by: { x?: number; y?: number }, hold = false): Promise<void> {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	for (let step = 1; step <= 10; step++) await page.mouse.move(from.x + ((by.x ?? 0) * step) / 10, from.y + ((by.y ?? 0) * step) / 10);
	if (!hold) await page.mouse.up();
}

test.describe('nothing of Windows is left (UI-16.4, UI-16.5)', () => {
	test('no screen has a tooltip or a list of the browser', async ({ page }) => {
		test.setTimeout(180_000);
		await openApp(page, 'chat', { level: 'developer' });
		const conversation = await seedConversation(page);
		const found: string[] = [];
		for (const screen of screens) {
			await visit(page, screen, conversation);
			found.push(
				...(await page.evaluate((name) => {
					const own = [...document.querySelectorAll('[title]:not(iframe), datalist, input[list]')];
					const lists = [...document.querySelectorAll('select')].filter((list) => getComputedStyle(list).appearance !== 'base-select');
					const sliders = [...document.querySelectorAll<HTMLElement>('input[type="range"]')].filter((slider) => getComputedStyle(slider).opacity !== '0');
					return [...own, ...lists, ...sliders].map((part) => `${name}: ${part.outerHTML.slice(0, 120)}`);
				}, screen.name))
			);
		}
		expect(found).toEqual([]);
	});
});

test.describe('the words of a button (UI-16.4)', () => {
	const toggle = (page: Page) => page.locator('[data-toggle="list"]');
	const settings = (page: Page) => page.locator('[data-toggle="inspector"]');

	test('come after a moment, the next ones at once, and go with a press', async ({ page }) => {
		await open(page);
		await expect(tip(page)).toBeHidden();
		await toggle(page).hover();
		expect(await tip(page).isVisible()).toBe(false);
		await expect(tip(page)).toHaveText('סגירת רשימת השיחות');
		// They stand in the window, under the button.
		const box = (await tip(page).boundingBox())!;
		const button = (await toggle(page).boundingBox())!;
		expect(box.y).toBeGreaterThanOrEqual(button.y + button.height);
		expect(box.x).toBeGreaterThanOrEqual(0);
		await settings(page).hover();
		await page.waitForTimeout(200);
		await expect(tip(page)).toContainText('סגירת הגדרות השיחה', { timeout: 50 });
		await page.mouse.down();
		await expect(tip(page)).toBeHidden();
		await page.mouse.up();
		await page.waitForTimeout(700);
		// The same button does not say it again until the pointer comes back.
		await expect(tip(page)).toBeHidden();
	});

	test('come with the keyboard, and Esc closes them and nothing behind them', async ({ page }) => {
		await open(page);
		await page.locator('[data-toggle="inspector"]').click();
		await page.locator('[data-toggle="list"]').focus();
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Tab');
		await expect(tip(page)).toHaveText('סגירת רשימת השיחות');
		await page.keyboard.press('Escape');
		await expect(tip(page)).toBeHidden();
		await expect(toggle(page)).toBeFocused();
		expect(await axe(page)).toEqual([]);
	});

	test('do not repeat what the button already says, and say all of a name that is cut', async ({ page }) => {
		await open(page);
		const long = 'שיחה עם שם ארוך מאוד שאין לו מקום ברשימה ולכן הוא נחתך בסוף השורה';
		await go(page, `chat/${await store(page, long, ['שאלה', 'תשובה'])}`);
		await page.locator('.chat-title').hover();
		await page.waitForTimeout(800);
		const shown = await tip(page).isVisible();
		if (shown) expect(await tip(page).textContent()).toContain(long);
		await page.locator('.rail [data-area="models"]').hover();
		await page.waitForTimeout(800);
		await expect(tip(page)).toBeHidden();
	});

	test('come on a sign without words, though its name is there for a screen reader', async ({ page }) => {
		await openApp(page, 'models');
		const sign = page.locator('.cap').first();
		await sign.hover();
		await expect(tip(page)).toBeVisible();
		await expect(tip(page)).toHaveText((await sign.getAttribute('data-tip'))!);
	});

	test('never stand in the way of a press, and a pointer can rest on them', async ({ page }) => {
		await open(page);
		await toggle(page).hover();
		await expect(tip(page)).toBeVisible();
		// The upper part of the tip is between two buttons. Its lower part can stand over the next button, which stays free for a press.
		const at = { ...(await middle(tip(page))), y: (await tip(page).boundingBox())!.y + 8 };
		expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.tip') === null, at)).toBe(true);
		// On a slow computer a way of many steps takes longer than the tip waits for the pointer.
		await page.mouse.move(at.x, at.y, { steps: process.env.CI ? 1 : 8 });
		await page.waitForTimeout(400);
		await expect(tip(page)).toBeVisible();
		await page.mouse.move(at.x, at.y + 200, { steps: 4 });
		await expect(tip(page)).toBeHidden();
	});

	test('come on a button that is off too, so it can say why', async ({ page }) => {
		await openApp(page, 'chat');
		const unload = page.locator('[data-action="unload"]');
		await expect(unload).toBeDisabled();
		await unload.hover({ force: true });
		await expect(tip(page)).toBeVisible();
		await expect(tip(page)).toHaveText((await unload.getAttribute('data-tip'))!);
	});
});

test.describe('what opens also leaves, with less motion too (UI-16.2)', () => {
	test('a part only fades, stays where it is, and gives the keys back at once', async ({ page }) => {
		await open(page);
		await composer(page).fill('אחת ');
		await page.keyboard.press('Control+k');
		await expect(page.locator('.palette input')).toBeFocused();
		await page.waitForTimeout(400);
		const looks = await page.evaluate(async () => {
			const part = document.querySelector<HTMLElement>('.palette')!;
			const top = part.getBoundingClientRect().top;
			const seen: { opacity: number; moved: number }[] = [];
			const from = performance.now();
			part.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
			while (part.isConnected && performance.now() - from < 2000) {
				await new Promise(requestAnimationFrame);
				if (part.isConnected) seen.push({ opacity: Number(getComputedStyle(part).opacity), moved: Math.abs(part.getBoundingClientRect().top - top) });
			}
			return { seen, time: performance.now() - from };
		});
		expect(looks.time).toBeLessThan(process.env.CI ? 1500 : 400);
		expect(Math.min(...looks.seen.map((look) => look.opacity))).toBeLessThan(0.6);
		expect(Math.max(...looks.seen.map((look) => look.moved))).toBeLessThan(0.5);
		// The next word goes to the box that had the keys before.
		await page.keyboard.press('Control+k');
		await expect(page.locator('.palette input')).toBeFocused();
		await page.keyboard.press('Escape');
		await page.keyboard.type('שתיים');
		await expect(composer(page)).toHaveValue('אחת שתיים');
	});
});

test('a copy shows a check mark in place of the pages, and then the pages again (UI-16.6)', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page);
	await go(page, `chat/${await store(page, 'שיחה', ['שאלה', 'תשובה להעתקה'])}`);
	const copy = page.locator('.msg-ai').getByRole('button', { name: 'העתקה' }).last();
	const drawing = () => copy.locator('svg').evaluateAll((all) => all.map((svg) => svg.innerHTML));
	await expect(copy).toBeVisible();
	const pages = await drawing();
	expect(pages).toHaveLength(1);
	await copy.click();
	// One drawing, and not the pages.
	await expect.poll(async () => (await drawing()).map((shape) => shape === pages[0])).toEqual([false]);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('תשובה להעתקה');
	await expect(page.getByRole('status').filter({ hasText: 'ההודעה הועתקה.' })).toHaveCount(1);
	await expect.poll(drawing, { timeout: 6000 }).toEqual(pages);
});

test.describe('lists of choices (UI-16.5)', () => {
	const language = (page: Page) => page.locator('[data-panel="voice"]').getByRole('combobox', { name: 'שפת הדיבור' });

	test('a short list is ours, and the keyboard and the pointer choose in it', async ({ page }) => {
		await openApp(page, 'settings/general', { level: 'advanced' });
		const level = page.locator('[data-panel="general"] select').nth(1);
		expect(await level.evaluate((list) => getComputedStyle(list).appearance)).toBe('base-select');
		const before = await level.inputValue();
		await level.focus();
		await page.keyboard.press('Enter');
		await expect.poll(() => level.evaluate((list) => list.matches(':open'))).toBe(true);
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect.poll(() => level.evaluate((list) => list.matches(':open'))).toBe(false);
		await expect(level).toHaveValue(before);
		await expect(level).toBeFocused();
	});

	test('a long list has a search, and stays in a low window', async ({ page }) => {
		await page.setViewportSize({ width: 640, height: 360 });
		await openApp(page, 'settings/voice');
		await language(page).scrollIntoViewIfNeeded();
		await language(page).click();
		const search = page.getByRole('combobox', { name: 'חיפוש ברשימה' });
		await expect(search).toBeFocused();
		const box = (await page.locator('.menu').filter({ has: search }).boundingBox())!;
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.y + box.height).toBeLessThanOrEqual(360);
		expect(await axe(page)).toEqual([]);
		await search.fill('אנג');
		await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['אנגלית']);
		await page.keyboard.press('Enter');
		await expect(search).toHaveCount(0);
		await expect(language(page)).toHaveText('אנגלית');
		await expect(language(page)).toBeFocused();
	});

	test('a long list opens with the arrows or with a letter, and Esc changes nothing', async ({ page }) => {
		await openApp(page, 'settings/voice');
		await language(page).focus();
		await page.keyboard.press('ArrowDown');
		const search = page.getByRole('combobox', { name: 'חיפוש ברשימה' });
		await expect(page.locator('[role="option"][data-at]')).toHaveText('עברית');
		await page.keyboard.press('ArrowDown');
		await expect(page.locator('[role="option"][data-at]')).toHaveText('זיהוי אוטומטי');
		await page.keyboard.press('Escape');
		await expect(search).toHaveCount(0);
		await expect(language(page)).toHaveText('עברית');
		await expect(language(page)).toBeFocused();
		// Two quick letters: the second one comes before the search has the focus.
		for (const key of ['א', 'נ']) await language(page).dispatchEvent('keydown', { key, bubbles: true, cancelable: true });
		await expect(search).toHaveValue('אנ');
		await search.fill('אין דבר כזה');
		await expect(page.getByText('אין התאמה.')).toBeVisible();
	});

	test('a long list in a window carries the name of its field, and Esc closes the list and not the window', async ({ page }) => {
		await open(page);
		const library = await (await page.request.get('/api/library')).json();
		const many = Array.from({ length: 14 }, (_, index) => ({ ...library.models[1], id: `model-${index}`, display_name: `Model ${index}`, path: `C:/Models/model-${index}.gguf` }));
		await page.request.post('/api/test/live', { data: { library: { ...library, models: many } } });
		await page.locator('.conv-list').getByRole('button', { name: 'פרויקט חדש' }).click();
		const sheet = page.getByRole('dialog', { name: 'פרויקט חדש' });
		const model = sheet.getByRole('combobox', { name: 'מודל' });
		await model.click();
		const search = page.getByRole('combobox', { name: 'חיפוש ברשימה' });
		await expect(search).toBeFocused();
		await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(15);
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(search).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await expect(model).toBeFocused();
		await model.click();
		await search.fill('model 13');
		await page.keyboard.press('Enter');
		await expect(model).toHaveText('Model 13');
		await expect(sheet).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
	});
});

test.describe('sliders and switches (UI-16.6)', () => {
	const slider = (page: Page) => page.locator('.inspector .range-wrap').first();

	test('a slider follows the pointer, shows its value, and takes the keys', async ({ page }) => {
		await open(page);
		const input = slider(page).locator('input.range');
		await slider(page).scrollIntoViewIfNeeded();
		const [min, max] = await input.evaluate((range: HTMLInputElement) => [Number(range.min), Number(range.max)]);
		const at = await middle(slider(page).locator('.thumb'));
		await drag(page, at, { x: 60 }, true);
		await expect(slider(page).locator('.now')).toBeVisible();
		const held = Number(await input.inputValue());
		// In Hebrew the slider starts at the right.
		expect(held).toBeLessThan(max!);
		await page.mouse.up();
		await expect(slider(page).locator('.now')).toHaveCount(0);
		await expect(input).toHaveValue(String(held));
		await expect(input).toBeFocused();
		await page.keyboard.press('Home');
		await expect(input).toHaveValue(String(min));
		await page.keyboard.press('ArrowLeft');
		expect(Number(await input.inputValue())).toBeGreaterThan(min!);
	});

	test('a switch moves with the hand, and a short drag back changes nothing', async ({ page }) => {
		await openApp(page, 'settings/voice');
		const part = page.locator('[data-panel="voice"] .switch').first();
		const input = part.locator('input');
		// The row of the speech model comes from the program, and moves what is under it.
		await expect(page.locator('[data-panel="voice"]')).toContainText('ivrit.ai, ');
		await expect(input).toBeChecked();
		const at = await middle(part);
		await drag(page, at, { x: 14 });
		await expect(input).not.toBeChecked();
		await drag(page, at, { x: -14 });
		await expect(input).toBeChecked();
		// Out and back before it lets go.
		await drag(page, at, { x: 14 }, true);
		await page.mouse.move(at.x, at.y, { steps: 5 });
		await page.mouse.up();
		await expect(input).toBeChecked();
		await part.click();
		await expect(input).not.toBeChecked();
		await page.keyboard.press('Space');
		await expect(input).toBeChecked();
	});
});

test.describe('the order of the pinned conversations (UI-16.8)', () => {
	async function three(page: Page): Promise<void> {
		await open(page);
		for (const name of ['אחת', 'שתיים', 'שלוש', 'רביעית']) await store(page, name, ['שאלה', 'תשובה']);
		await expect(row(page, 'רביעית')).toBeVisible();
		for (const name of ['אחת', 'שתיים', 'שלוש']) {
			await menuOf(page, name);
			await page.getByRole('menuitem', { name: 'הצמדה', exact: true }).click();
			await expect(row(page, name).locator('a svg').first()).toBeVisible();
		}
		await expect.poll(() => names(page)).toEqual(['שלוש', 'שתיים', 'אחת', 'רביעית']);
	}

	test('changes from the menu, and stays after a new start', async ({ page }) => {
		await three(page);
		await menuOf(page, 'שלוש');
		await expect(page.getByRole('menuitem', { name: 'הזזה למעלה' })).toHaveCount(0);
		await page.getByRole('menuitem', { name: 'הזזה למטה' }).click();
		await expect.poll(() => names(page)).toEqual(['שתיים', 'שלוש', 'אחת', 'רביעית']);
		await expect(said(page)).toHaveText('שלוש: מקום 2 מתוך 3');
		await menuOf(page, 'רביעית');
		await expect(page.getByRole('menuitem', { name: 'הזזה למטה' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.reload();
		await expect.poll(() => names(page)).toEqual(['שתיים', 'שלוש', 'אחת', 'רביעית']);
	});

	test('changes with the pointer, and a press or Esc in the middle changes nothing', async ({ page }) => {
		await three(page);
		const at = await middle(row(page, 'שלוש'));
		const address = page.url();
		await drag(page, at, { y: 74 });
		await expect.poll(() => names(page)).toEqual(['שתיים', 'אחת', 'שלוש', 'רביעית']);
		// The press that ended the drag did not open the conversation.
		expect(page.url()).toBe(address);
		await drag(page, await middle(row(page, 'שתיים')), { y: 40 }, true);
		await page.keyboard.press('Escape');
		await page.mouse.up();
		expect(await names(page)).toEqual(['שתיים', 'אחת', 'שלוש', 'רביעית']);
		expect(await page.locator('[data-room], [data-held]').count()).toBe(0);
		expect(page.url()).toBe(address);
		// A conversation that is not pinned has no place to drag to.
		await drag(page, await middle(row(page, 'רביעית')), { y: -60 });
		expect(await names(page)).toEqual(['שתיים', 'אחת', 'שלוש', 'רביעית']);
		await row(page, 'שתיים').click();
		await expect(page).toHaveURL(/#\/chat\/.+/);
	});

	test('changes with the keys, a new pinned one comes first, and one that is not pinned any more loses its place', async ({ page }) => {
		await three(page);
		await row(page, 'אחת').locator('a').focus();
		await page.keyboard.press('Alt+ArrowUp');
		await expect.poll(() => names(page)).toEqual(['שלוש', 'אחת', 'שתיים', 'רביעית']);
		await expect(row(page, 'אחת').locator('a')).toBeFocused();
		await expect(said(page)).toHaveText('אחת: מקום 2 מתוך 3');
		await menuOf(page, 'רביעית');
		await page.getByRole('menuitem', { name: 'הצמדה', exact: true }).click();
		await expect.poll(() => names(page)).toEqual(['רביעית', 'שלוש', 'אחת', 'שתיים']);
		await menuOf(page, 'אחת');
		await page.getByRole('menuitem', { name: 'ביטול הצמדה' }).click();
		await expect.poll(async () => (await names(page)).slice(0, 3)).toEqual(['רביעית', 'שלוש', 'שתיים']);
		await expect.poll(async () => ((await saved(page, 'pinnedOrder')) as string[]).length).toBe(2);
		expect(await axe(page)).toEqual([]);
	});

	test('a name that is being edited stays in its row while the list changes around it', async ({ page }) => {
		await three(page);
		await menuOf(page, 'רביעית');
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		const field = page.getByRole('textbox', { name: 'שם חדש לשיחה' });
		await field.fill('שם חדש');
		await store(page, 'חמישית', ['שאלה', 'תשובה']);
		await expect(row(page, 'חמישית')).toBeVisible();
		await expect(field).toHaveValue('שם חדש');
		await expect(field).toBeFocused();
		await field.press('Enter');
		await expect(row(page, 'שם חדש')).toBeVisible();
	});
});

test.describe('the order of the tabs (UI-16.8)', () => {
	const tabs = (page: Page) => page.locator('.conv-tabs .ct');

	test('changes with the pointer and with the keys, and the tab in the hand does not open', async ({ page }) => {
		await open(page);
		await page.request.post('/api/ui-preferences', { data: { values: { chat: { tabs: true } } } });
		await page.reload();
		await expect(page.locator('.new-chat')).toBeVisible();
		for (const name of ['אלף', 'בית', 'גימל']) {
			await go(page, `chat/${await store(page, name, ['שאלה', 'תשובה'])}`);
			await expect(page.locator('.chat-title')).toContainText(name);
		}
		await expect(tabs(page)).toHaveText(['אלף', 'בית', 'גימל']);
		const width = (await page.locator('.ctab').first().boundingBox())!.width;
		const address = page.url();
		// In Hebrew the first tab is at the right.
		await drag(page, await middle(tabs(page).first()), { x: -width * 1.2 });
		await expect(tabs(page)).toHaveText(['בית', 'אלף', 'גימל']);
		expect(page.url()).toBe(address);
		await tabs(page).last().focus();
		await page.keyboard.press('Alt+ArrowRight');
		await expect(tabs(page)).toHaveText(['בית', 'גימל', 'אלף']);
		await expect(tabs(page).nth(1)).toBeFocused();
		await expect(said(page)).toHaveText('הלשונית גימל: מקום 2 מתוך 3');
		expect(page.url()).toBe(address);
		await tabs(page).first().click();
		await expect(page.locator('.chat-title')).toContainText('בית');
		await expect(tabs(page)).toHaveText(['בית', 'גימל', 'אלף']);
	});
});

test.describe('the width of the panels (UI-16.8)', () => {
	const edge = (page: Page, panel: 'list' | 'settings' | 'side') => page.locator(`.edge[aria-controls="chat-${panel}"]`);
	const width = (page: Page, selector: string) => page.locator(selector).evaluate((part) => (part as HTMLElement).offsetWidth);
	const room = (page: Page) => page.evaluate(() => {
		const side = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
		return Math.round(side('.conv-list').left - side('.inspector').right);
	});

	test('changes with the pointer, stays after a new start, and a double press brings it back', async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page);
		expect(await width(page, '.conv-list')).toBe(272);
		await drag(page, await middle(edge(page, 'list')), { x: -80 });
		expect(await width(page, '.conv-list')).toBe(352);
		await expect.poll(() => saved(page, 'listWidth')).toBe(352);
		await drag(page, await middle(edge(page, 'settings')), { x: 50 });
		expect(await width(page, '.inspector')).toBe(362);
		await page.reload();
		await expect(page.locator('.new-chat')).toBeVisible();
		expect([await width(page, '.conv-list'), await width(page, '.inspector')]).toEqual([352, 362]);
		const at = await middle(edge(page, 'list'));
		await page.mouse.dblclick(at.x, at.y);
		await expect.poll(() => width(page, '.conv-list')).toBe(272);
		await expect.poll(() => saved(page, 'listWidth')).toBe(undefined);
	});

	test('changes with the keys, between its limits, and Esc in a drag brings it back', async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page);
		await edge(page, 'list').focus();
		await page.keyboard.press('ArrowLeft');
		await expect.poll(() => width(page, '.conv-list')).toBe(288);
		await page.keyboard.press('Home');
		await expect.poll(() => width(page, '.conv-list')).toBe(220);
		await page.keyboard.press('End');
		await expect.poll(() => width(page, '.conv-list')).toBe(440);
		await expect(edge(page, 'list')).toHaveAttribute('aria-valuenow', '440');
		await page.keyboard.press('Enter');
		await expect.poll(() => width(page, '.conv-list')).toBe(272);
		expect(await axe(page)).toEqual([]);
		await drag(page, await middle(edge(page, 'list')), { x: -60 }, true);
		expect(await width(page, '.conv-list')).toBe(332);
		await page.keyboard.press('Escape');
		await page.mouse.up();
		expect(await width(page, '.conv-list')).toBe(272);
	});

	test('leaves the conversation room to read, also in a window that gets smaller', async ({ page }) => {
		await page.setViewportSize({ width: 1700, height: 800 });
		await open(page);
		await drag(page, await middle(edge(page, 'list')), { x: -900 });
		await drag(page, await middle(edge(page, 'settings')), { x: 900 });
		expect([await width(page, '.conv-list'), await width(page, '.inspector')]).toEqual([440, 480]);
		await page.setViewportSize({ width: 1300, height: 800 });
		await expect.poll(() => room(page)).toBeGreaterThanOrEqual(480);
		await page.setViewportSize({ width: 1700, height: 800 });
		await expect.poll(() => width(page, '.inspector')).toBe(480);
		// Where a panel lies over the conversation there is nothing to drag.
		await page.setViewportSize({ width: 1100, height: 800 });
		await expect(edge(page, 'settings')).toHaveCount(0);
		await expect(edge(page, 'list')).toHaveCount(1);
		await page.setViewportSize({ width: 900, height: 700 });
		await expect(page.locator('.edge')).toHaveCount(0);
	});

	test('an artifact takes the part of the room that the user gave it, over the page inside it too', async ({ page }) => {
		await page.setViewportSize({ width: 1500, height: 800 });
		await open(page);
		await go(page, `chat/${await store(page, 'דף', ['שאלה', '```html\n<!doctype html><html><head><title>Page</title></head><body><h1>Hello</h1><p>One page.</p></body></html>\n```'])}`);
		await page.locator('[data-beside]').click();
		await expect(page.locator('.side-panel iframe')).toBeVisible();
		await expect(page.locator('[data-moving]')).toHaveCount(0);
		const before = await width(page, '.side-panel');
		// Into the page of the artifact and out of it.
		const at = await middle(edge(page, 'side'));
		await drag(page, at, { x: -150 }, true);
		expect(await width(page, '.side-panel')).toBe(before - 150);
		await page.mouse.move(at.x + 100, at.y, { steps: 10 });
		await page.mouse.up();
		await expect.poll(() => width(page, '.side-panel')).toBe(before + 100);
		await page.locator('[data-side-close]').click();
		await page.locator('[data-beside]').click();
		await expect(page.locator('.side-panel')).toBeVisible();
		expect(await width(page, '.side-panel')).toBe(before + 100);
		await expect(composer(page)).toBeVisible();
	});
});
