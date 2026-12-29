// The second list of fixes of 29 December 2026, wave 1. The text cursor of a field that has the focus: in the window of Windows a
// field without it takes no letters, although it is the active element, so these tests look at the cursor and not only at the focus.
import { expect, test, type Page } from '@playwright/test';
import { go, openApp, pushLive } from './helpers';
import { composer, loaded, open, script } from './ui11-helpers';

// The place of the cursor in the field that has the focus, or what is wrong.
const cursor = (page: Page, field: string) =>
	page.evaluate((selector) => {
		const active = document.activeElement;
		if (!active?.matches(selector)) return `the focus is in ${active?.tagName}`;
		return getSelection()?.rangeCount ? (active as HTMLTextAreaElement).selectionStart : 'no cursor';
	}, field);
// The router clears the selection a moment after the move, so the cursor has to be there after that too.
async function writes(page: Page, at: number, field = 'textarea[data-composer]') {
	await expect.poll(() => cursor(page, field)).toBe(at);
	await page.waitForTimeout(150);
	expect(await cursor(page, field)).toBe(at);
}
const send = async (page: Page, text: string) => {
	await composer(page).click();
	await page.keyboard.type(text);
	await page.keyboard.press('Enter');
	await expect(page.locator('.msg-user').last()).toContainText(text);
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
};

test.describe('the message box takes letters', () => {
	test('after the first answer, in a new conversation, and back from another screen', async ({ page }) => {
		await open(page);
		await writes(page, 0);
		await script(page, { reply: 'Done.' });
		await send(page, 'One');
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]+$/);
		await writes(page, 0);
		await send(page, 'Two');
		await writes(page, 0);
		await page.getByRole('button', { name: /שיחה חדשה/ }).first().click();
		await expect(page).toHaveURL(/#\/chat$/);
		await writes(page, 0);
		await page.locator('.rail [data-area="models"]').click();
		await expect(page.locator('[data-model-name]').first()).toBeVisible();
		await page.locator('.rail [data-area="chat"]').click();
		await writes(page, 0);
	});

	test('a draft that waited gets the cursor back where it was', async ({ page }) => {
		await open(page);
		await composer(page).click();
		await page.keyboard.type('Hello world');
		await composer(page).evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(5, 5));
		await writes(page, 5);
		await page.locator('.rail [data-area="models"]').click();
		await expect(page.locator('[data-model-name]').first()).toBeVisible();
		await page.locator('.rail [data-area="chat"]').click();
		await writes(page, 5);
		await page.keyboard.type(',');
		await expect(composer(page)).toHaveValue('Hello, world');
	});

	test('a selection of text in an answer stays, and does not go to the box', async ({ page }) => {
		await open(page);
		await script(page, { reply: 'Some words to copy.' });
		await send(page, 'One');
		const word = await page.locator('.msg-ai .body').last().evaluate((body) => {
			const text = document.createTreeWalker(body, NodeFilter.SHOW_TEXT).nextNode()!;
			const range = document.createRange();
			range.setStart(text, 0);
			range.setEnd(text, 4);
			const { x, y, width, height } = range.getBoundingClientRect();
			return { x: x + width / 2, y: y + height / 2 };
		});
		await page.mouse.dblclick(word.x, word.y);
		await page.waitForTimeout(150);
		expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe('Some');
	});
});

test('the search of "Discover and download" is ready for typing, and a tab that was chosen by the keyboard keeps the focus', async ({ page }) => {
	await openApp(page, 'models');
	await go(page, 'discover');
	await writes(page, 0, 'input');
	await page.keyboard.type('qwen');
	await expect(page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ })).toHaveValue('qwen');
	const tab = page.getByRole('tab', { name: 'גילוי והורדה' });
	await tab.focus();
	await page.keyboard.press('ArrowLeft');
	await expect(page.getByRole('tab', { name: 'הורדות' })).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(tab).toBeFocused();
});

test('the tools button shows only for a model that can use tools', async ({ page }) => {
	await openApp(page, 'chat', { level: 'advanced', live: loaded });
	const tools = page.locator('.composer').getByRole('button', { name: /^כלים:/ });
	await expect(tools).toBeVisible();
	const library = await page.evaluate(async () => (await fetch('/api/library')).json());
	const id = 'qwen3-30b-a3b';
	for (const [supports, count] of [[false, 0], [null, 0], [true, 1]] as const) {
		const models = library.models.map((model: { id: string; metadata: object }) => (model.id === id ? { ...model, metadata: { ...model.metadata, supports_tools: supports } } : model));
		await pushLive(page, { library: { ...library, models } });
		await expect(tools).toHaveCount(count);
	}
	// The model is told by its picture and its name, with no dot.
	await expect(page.locator('.chat-head .model-chip .live-dot')).toHaveCount(0);
});
