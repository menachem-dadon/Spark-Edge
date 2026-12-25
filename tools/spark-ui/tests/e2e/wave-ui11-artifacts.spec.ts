// Wave UI-11, part 3: the pages, drawings and diagrams that a model made, beside the conversation (15.17).
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { axe, go, said } from './helpers';
import { ask, composer, open, script, store, toast } from './ui11-helpers';

const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``;
const site = (title: string, body: string) => `<!doctype html>\n<html><head><title>${title}</title></head><body>${body}</body></html>`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>כוורת</title><circle id="c" cx="5" cy="5" r="4"/></svg>';
const FLOW = 'flowchart TD\n A[Start] --> B[End]';
const panel = (page: Page) => page.locator('.side-panel');
// The frame of an artifact inside the message, and its button that opens it beside the conversation.
const block = (page: Page, name: string) => page.locator('.msg-ai [data-made]').filter({ hasText: name });
const card = (page: Page, name: string) => block(page, name).locator('[data-beside]');
const full = (page: Page) => page.locator('.full');
const inner = (page: Page) => page.frameLocator('.side-panel iframe');

async function show(page: Page, texts: string[], options: Parameters<typeof open>[1] = {}): Promise<void> {
	await open(page, options);
	await go(page, `chat/${await store(page, 'דפים', texts)}`);
	await expect(page.locator('[data-beside]').first()).toBeVisible();
}

const three = ['בנה דף', `הנה:\n\n${fence('html', site('חנות', '<p id="p">one</p>'))}`, 'ועכשיו', `שיניתי:\n\n${fence('html', site('חנות', '<p id="p">two</p>'))}\n\n${fence('svg', SVG)}\n\n${fence('mermaid', FLOW)}`];

test.describe('artifacts', () => {
	test('the frame of a page opens the panel, with versions, code, copy and a file', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await show(page, three);
		// One frame for each one, which shows it and names it. Nothing stands under the text a second time.
		await expect(page.locator('.msg-ai [data-made]')).toHaveCount(4);
		await expect(page.locator('.msg-ai .codeblock, .msg-ai .mermaid-block')).toHaveCount(4);
		await expect(block(page, 'חנות').first()).toContainText('HTML · גרסה 1 מתוך 2');
		await expect(block(page, 'חנות').nth(1)).toContainText('HTML · גרסה 2 מתוך 2');
		await expect(block(page, 'חנות').nth(1).locator('.page-view iframe')).toBeVisible();
		await card(page, 'חנות').nth(1).click();
		await expect(block(page, 'חנות').nth(1)).toHaveAttribute('data-made', 'open');
		await expect(card(page, 'חנות').nth(1)).toHaveText('פתוח בצד');
		await expect(panel(page)).toHaveAccessibleName('חנות');
		await expect(panel(page).locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(inner(page).locator('#p')).toHaveText('two');
		await expect(panel(page).getByRole('button', { name: 'תצוגה' })).toBeFocused();
		// The settings of the conversation make room, and come back at the end.
		await expect(page.locator('.inspector')).toBeHidden();
		await expect(panel(page).getByRole('button', { name: 'הגרסה הבאה' })).toBeDisabled();
		await panel(page).getByRole('button', { name: 'הגרסה הקודמת' }).click();
		await expect(inner(page).locator('#p')).toHaveText('one');
		await expect(card(page, 'חנות').first()).toHaveAttribute('aria-pressed', 'true');
		await panel(page).getByRole('button', { name: 'קוד', exact: true }).click();
		await expect(panel(page).locator('pre')).toContainText('<p id="p">one</p>');
		await panel(page).getByRole('button', { name: 'העתקת הקוד' }).click();
		await expect(said(page)).toContainText('הועתק');
		expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n')).toBe(site('חנות', '<p id="p">one</p>'));
		const download = page.waitForEvent('download');
		await panel(page).getByRole('button', { name: 'שמירה כקובץ' }).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe('חנות.html');
		expect(await readFile(await file.path(), 'utf8')).toBe(site('חנות', '<p id="p">one</p>'));
		await expect(toast(page)).toContainText('בלי ההגנה');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
		await expect(card(page, 'חנות').first()).toHaveText('פתיחה בצד');
		await expect(page.locator('.inspector')).toBeVisible();
	});

	test('a page takes the whole window under the title bar, and Esc goes back to the same place', async ({ page }) => {
		await show(page, three);
		await block(page, 'חנות').nth(1).getByRole('button', { name: 'מסך מלא' }).click();
		await expect(full(page)).toHaveAccessibleName('חנות');
		const frame = full(page).locator('iframe');
		await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(full(page).frameLocator('iframe').locator('#p')).toHaveText('two');
		const sizes = await page.evaluate(() => {
			const view = document.querySelector('.full')!.getBoundingClientRect();
			const inner = document.querySelector('.full iframe')!.getBoundingClientRect();
			return { left: view.left, right: innerWidth - view.right, bottom: innerHeight - view.bottom, top: view.top - document.querySelector('.titlebar')!.getBoundingClientRect().bottom, width: innerWidth - inner.width, height: view.height - inner.height };
		});
		expect(sizes).toMatchObject({ left: 0, right: 0, bottom: 0, top: 0, width: 0 });
		expect(sizes.height).toBeLessThan(110);
		expect(await axe(page)).toEqual([]);
		// Esc works also after a press inside the page, whose keys stay in the frame.
		await full(page).frameLocator('iframe').locator('#p').click();
		await page.keyboard.press('Escape');
		await expect(full(page)).toHaveCount(0);
		await expect(block(page, 'חנות').nth(1)).toBeVisible();
	});

	test('a diagram in the whole window can be made larger, moved, and fitted again', async ({ page }) => {
		await show(page, ['q', fence('mermaid', FLOW)]);
		await page.locator('.mermaid-block svg').first().waitFor();
		await page.locator('.mermaid-block').getByRole('button', { name: 'התרשים במסך מלא' }).click();
		const art = full(page).locator('.full-art > svg');
		const percent = async () => Number.parseInt(await full(page).locator('.percent').innerText(), 10);
		const box = async () => (await art.boundingBox())!;
		await expect(art).toBeVisible();
		await expect(full(page).getByRole('button', { name: 'התאמה לחלון' })).toBeDisabled();
		const stage = (await full(page).locator('.full-stage').boundingBox())!;
		const fitted = await box();
		expect(fitted.height).toBeLessThanOrEqual(stage.height);
		expect(Math.abs(fitted.x + fitted.width / 2 - stage.x - stage.width / 2)).toBeLessThan(2);
		const start = await percent();
		await full(page).getByRole('button', { name: 'הגדלה' }).click();
		expect(await percent()).toBeGreaterThan(start);
		await page.keyboard.press('Escape');
		await expect(full(page)).toHaveCount(0);
		await page.locator('.mermaid-block').getByRole('button', { name: 'התרשים במסך מלא' }).click();
		await expect(full(page).locator('.full-stage')).toBeFocused();
		for (let press = 0; press < 5; press++) await page.keyboard.press('+');
		const large = await box();
		expect(large.width).toBeGreaterThan(fitted.width * 2.5);
		// The wheel with Ctrl keeps the point under the pointer, and a drag moves the diagram.
		const at = { x: stage.x + 300, y: stage.y + 200 };
		const before = { x: (at.x - large.x) / large.width, y: (at.y - large.y) / large.height };
		await page.mouse.move(at.x, at.y);
		await page.keyboard.down('Control');
		await page.mouse.wheel(0, 100);
		await page.keyboard.up('Control');
		const zoomed = await box();
		expect(zoomed.width).toBeLessThan(large.width);
		expect(Math.abs((at.y - zoomed.y) / zoomed.height - before.y)).toBeLessThan(0.02);
		for (let press = 0; press < 3; press++) await page.keyboard.press('+');
		const held = await box();
		await page.mouse.down();
		await page.mouse.move(at.x, at.y - 60);
		await page.mouse.up();
		expect(Math.abs((await box()).y - held.y + 60)).toBeLessThan(2);
		await page.keyboard.press('0');
		expect(Math.abs((await box()).width - fitted.width)).toBeLessThan(2);
		expect(await axe(page)).toEqual([]);
	});

	test('a block inside a list or a quote has its frame, and code that is not an artifact stays as it was', async ({ page }) => {
		await show(page, ['q', `1. First\n\n   ${fence('html', site('ברשימה', '<p id="p">x</p>')).replaceAll('\n', '\n   ')}\n\n> ${fence('svg', SVG).replaceAll('\n', '\n> ')}\n\n${fence('html', '<b>short</b>')}\n\n${fence('js', 'let a = 1;')}`]);
		await expect(block(page, 'ברשימה')).toHaveCount(1);
		await expect(block(page, 'כוורת')).toHaveCount(1);
		await expect(page.locator('.msg-ai [data-made]')).toHaveCount(2);
		await expect(page.locator('.msg-ai .codeblock')).toHaveCount(4);
		await expect(page.locator('.msg-ai .codeblock').last().locator('.codeblock-head')).toContainText('js');
		await card(page, 'ברשימה').click();
		await expect(inner(page).locator('#p')).toHaveText('x');
	});

	test('a drawing runs in the closed frame, and the app draws a diagram', async ({ page }) => {
		await show(page, three);
		await card(page, 'כוורת').click();
		await expect(panel(page).locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(inner(page).locator('#c')).toBeVisible();
		await panel(page).getByRole('button', { name: 'מסך מלא' }).click();
		await expect(page.getByRole('dialog', { name: 'כוורת' }).locator('iframe')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(panel(page)).toBeVisible();
		await card(page, 'תרשים Mermaid').click();
		await expect(panel(page).locator('.art-svg svg')).toBeVisible();
		await expect(panel(page)).toContainText('בלי אינטרנט');
		const download = page.waitForEvent('download');
		await panel(page).getByRole('button', { name: 'שמירה כקובץ' }).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe('תרשים Mermaid.mmd');
		// Edge closes when its page goes away in the middle of a download.
		expect(await readFile(await file.path(), 'utf8')).toBe(FLOW);
	});

	test('a broken diagram says what is wrong, and its code stays', async ({ page }) => {
		await show(page, ['q', fence('mermaid', 'flowchart TD\n A[Start --> B')]);
		await expect(page.locator('.mermaid-block')).toContainText('Mermaid לא הצליח לקרוא');
		await page.locator('[data-beside]').click();
		await expect(panel(page).locator('.callout')).toContainText('Mermaid לא הצליח לקרוא');
		await expect(panel(page).getByRole('button', { name: 'מסך מלא' })).toBeDisabled();
		await panel(page).getByRole('button', { name: 'קוד', exact: true }).click();
		await expect(panel(page).locator('pre')).toContainText('A[Start --> B');
	});

	test('a page that wants to reach the app or the internet cannot', async ({ page }) => {
		const probe = [
			'<ul id="r"></ul><img src="https://example.com/pixel.png" alt="">',
			'<script>',
			'const add = (id, value) => { const li = document.createElement("li"); li.id = id; li.textContent = value; document.getElementById("r").append(li); };',
			'try { add("parent", String(parent.document.title)); } catch { add("parent", "blocked"); }',
			'try { add("storage", String(localStorage.length)); } catch { add("storage", "blocked"); }',
			'try { top.location.href = "about:blank"; add("top", "open"); } catch { add("top", "blocked"); }',
			'add("popup", window.open("https://example.com/") ? "open" : "blocked");',
			'fetch("/api/application").then(() => add("fetch", "open"), () => add("fetch", "blocked"));',
			'</script>'
		].join('\n');
		await show(page, ['q', `${fence('html', site('סקרן', probe))}\n\n${fence('html', site('רגיל', '<p id="p">x</p>'))}`]);
		await card(page, 'סקרן').click();
		for (const id of ['parent', 'storage', 'top', 'popup', 'fetch']) await expect(inner(page).locator(`#${id}`)).toHaveText('blocked');
		await expect(panel(page).locator('iframe')).toHaveAttribute('src', '/preview.html');
		await panel(page).getByRole('button', { name: 'לאפשר טעינה מהאינטרנט לתצוגה הזו' }).click();
		await expect(panel(page).locator('iframe')).toHaveAttribute('src', '/preview.html?net=1');
		await expect(panel(page)).toContainText('מותר לו לטעון קבצים מהאינטרנט');
		await expect(inner(page).locator('#fetch')).toHaveText('blocked');
		// The permission is for this page only.
		await card(page, 'רגיל').click();
		await expect(panel(page).locator('iframe')).toHaveAttribute('src', '/preview.html');
		await expect(inner(page).locator('#p')).toHaveText('x');
	});

	test('a page that never ends does not stop the app, and can be closed', async ({ page }) => {
		await show(page, ['q', fence('html', site('תקוע', '<p id="p">x</p><script>setTimeout(() => { for (;;); }, 300)</script>'))]);
		await card(page, 'תקוע').click();
		await expect(panel(page).locator('iframe')).toBeVisible();
		await page.waitForTimeout(700);
		await composer(page).fill('עדיין עובד');
		await expect(composer(page)).toHaveValue('עדיין עובד');
		await panel(page).getByRole('button', { name: 'סגירת התוצר' }).click();
		await expect(panel(page)).toHaveCount(0);
	});

	test('a new version from the next answer shows at once, unless an older one is open', async ({ page }) => {
		await show(page, three.slice(0, 2));
		await page.locator('[data-beside]').click();
		await expect(inner(page).locator('#p')).toHaveText('one');
		await script(page, { chunk: 60, reply: fence('html', site('חנות', '<p id="p">next</p>')) });
		await ask(page, 'שפר');
		await expect(inner(page).locator('#p')).toHaveText('next');
		await panel(page).getByRole('button', { name: 'הגרסה הקודמת' }).click();
		await script(page, { chunk: 60, reply: fence('html', site('חנות', '<p id="p">third</p>')) });
		await ask(page, 'עוד');
		await expect(panel(page).locator('.art-ver')).toContainText('1/3');
		await expect(inner(page).locator('#p')).toHaveText('one');
	});

	test('the settings of the conversation and another conversation close it', async ({ page }) => {
		await show(page, three);
		await card(page, 'כוורת').click();
		await page.locator('[data-toggle="inspector"]').click();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator('.inspector')).toBeVisible();
		await card(page, 'כוורת').click();
		await expect(panel(page)).toBeVisible();
		await go(page, `chat/${await store(page, 'אחרת', ['a', 'b'])}`);
		await expect(page.locator('.chat-title')).toHaveText('אחרת');
		await expect(panel(page)).toHaveCount(0);
	});

	test('in a middle window it takes the place of the list, and in a narrow one it covers the conversation', async ({ page }) => {
		await page.setViewportSize({ width: 1000, height: 700 });
		await show(page, three, { locale: 'en' });
		await page.locator('[data-toggle="inspector"]').click();
		await page.locator('[data-beside]').nth(1).click();
		await expect(page.locator('.conv-list')).toBeHidden();
		await expect(page.locator('.chat-main')).toBeVisible();
		await page.locator('[data-toggle="list"]').click();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator('.conv-list')).toBeVisible();
		await page.setViewportSize({ width: 700, height: 700 });
		await page.locator('[data-beside]').nth(1).click();
		await expect(panel(page)).toHaveAttribute('role', 'dialog');
		expect(await page.locator('.chat-main').evaluate((element: HTMLElement) => element.inert)).toBe(true);
		const box = (await panel(page).boundingBox())!;
		const chat = (await page.locator('.chat').boundingBox())!;
		expect(Math.abs(box.width - chat.width)).toBeLessThan(2);
		await page.keyboard.press('Escape');
		await expect(composer(page)).toBeFocused();
	});
});
