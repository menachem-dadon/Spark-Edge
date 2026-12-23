// Which model answers, stopping and unloading it from the chat, the way back to the conversation, and showing another version
// of an answer. The test manager loads a model that a request names, as the real one does, so a model that loads by itself shows.
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, pushLive, type OpenOptions } from './helpers';

const QWEN = 'qwen3-30b-a3b';
const GEMMA = 'gemma-3-12b';

function models(status: Partial<Record<string, string>>) {
	return { data: [QWEN, GEMMA].map((id) => ({ id, status: { value: status[id] ?? 'unloaded' } })), stale: false };
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'הודעה', exact: true });
const answers = (page: Page) => page.locator('.msg-ai');
const chip = (page: Page) => page.locator('.chat-head .model-chip');
const eject = (page: Page) => page.locator('.chat-head [data-action="unload"]');
const picker = (page: Page) => page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });
const rail = (page: Page, area: string) => page.locator(`.rail [data-area="${area}"]`);

// Where the arrow of the picker and the unload button are.
const place = (page: Page) => page.locator('.chat-head').evaluate((head) => ['.model-chip > svg:last-child', '.eject'].map((part) => Math.round(head.querySelector(part)!.getBoundingClientRect().x)));

async function script(page: Page, value: Record<string, unknown>) {
	await page.request.post('/api/test/chat', { data: value });
}

interface Stored {
	id: string;
	messages: { role: string; content: string; model?: string }[];
}

async function state(page: Page) {
	return (await (await page.request.get('/api/test/chat')).json()) as { requests: { body: { model: string }; background?: boolean }[]; conversations: Stored[] };
}

// The models that the window asked to load or to unload, with what it sent.
function watch(page: Page) {
	const loads: string[] = [];
	const unloads: Record<string, unknown>[] = [];
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (path === '/models/load') loads.push((request.postDataJSON() as { model: string }).model);
		if (path === '/models/unload') unloads.push(request.postDataJSON() as Record<string, unknown>);
	});
	return { loads, unloads };
}

async function openChat(page: Page, status: Partial<Record<string, string>>, options: OpenOptions = {}) {
	await openApp(page, 'chat', { live: { models: models(status) }, ...options });
	await expect(composer(page)).toBeVisible();
}

async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}

async function seed(page: Page, name: string, model = QWEN, time = Date.now(), second = '') {
	const user = { id: `u${Math.random().toString(16).slice(2, 10)}`, parent: null, children: [] as string[], role: 'user', content: `שאלה של ${name}`, created_at: time };
	const replies = [`תשובה של ${name}`, ...(second ? [second] : [])].map((content) => ({ id: `a${Math.random().toString(16).slice(2, 10)}`, parent: user.id, children: [], role: 'assistant', content, model, created_at: time, finish: 'stop' }));
	user.children.push(...replies.map((reply) => reply.id));
	const response = await page.request.post('/api/conversations', { data: { name, model, settings: {}, messages: [user, ...replies], current: replies.at(-1)?.id, created_at: time, updated_at: time } });
	return ((await response.json()) as { id: string }).id;
}

test.describe('the picker shows the model that is loaded', () => {
	test('a conversation of another model does not change the picker, and a message goes to the loaded model', async ({ page }) => {
		const asked = watch(page);
		await openChat(page, { [QWEN]: 'loaded' });
		const id = await seed(page, 'שיחה עם Gemma', GEMMA);
		await page.goto(`/#/chat/${id}`);
		await expect(answers(page)).toContainText('תשובה של שיחה עם Gemma');
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
		await expect(chip(page)).not.toContainText('Gemma');
		await send(page, 'המשך');
		await expect(answers(page).last()).toContainText('שלום! זו תשובה לדוגמה.');
		const sent = await state(page);
		expect(sent.requests.map((request) => request.body.model)).toEqual(sent.requests.map(() => QWEN));
		expect(asked.loads).toEqual([]);
		// Gemma did not take the place of the loaded model.
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
	});

	test('without a loaded model the picker says so, a message waits in the box, and nothing loads by itself', async ({ page }) => {
		const asked = watch(page);
		await openChat(page, {});
		await expect(chip(page)).toHaveText('אין מודל טעון');
		// The unload button keeps its place, and does nothing until a model is loaded.
		await expect(eject(page)).toBeDisabled();
		await expect(eject(page)).toHaveAccessibleName('אין מודל טעון');
		await expect(page.locator('.new-chat p')).toHaveCount(0);
		const before = await place(page);
		await send(page, 'הודעה שמחכה');
		await expect(picker(page)).toBeVisible();
		await expect(picker(page)).toContainText('כדי לשלוח צריך מודל טעון');
		await expect(composer(page)).toHaveValue('הודעה שמחכה');
		await expect(page).toHaveURL(/#\/chat$/);
		expect(await axe(page)).toEqual([]);
		expect((await state(page)).requests).toEqual([]);
		expect(asked.loads).toEqual([]);

		// The choice loads the model, and the picker names it from the press on.
		await picker(page).locator(`[data-model="${GEMMA}"]`).click();
		await expect(chip(page)).toContainText('Gemma 3 12B');
		await expect(eject(page)).toBeEnabled();
		expect(await place(page)).toEqual(before);
		await expect(composer(page)).toHaveValue('הודעה שמחכה');
		await composer(page).press('Enter');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		expect(asked.loads).toEqual([GEMMA]);
		expect((await state(page)).requests[0]?.body.model).toBe(GEMMA);
	});

	test('the default model of the settings loads with the message, and until then it is not shown as active', async ({ page }) => {
		const asked = watch(page);
		await openChat(page, {});
		const application = (await (await page.request.get('/api/application')).json()) as Record<string, unknown>;
		await pushLive(page, { application: { ...application, default_model: GEMMA } });
		await expect(page.locator('.gen-status')).toContainText('בשליחה ייטען מודל ברירת המחדל: Gemma 3 12B');
		await expect(chip(page)).toHaveText('אין מודל טעון');
		expect(asked.loads).toEqual([]);
		await send(page, 'שאלה');
		await expect(chip(page)).toContainText('Gemma 3 12B');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		expect(asked.loads).toEqual([GEMMA]);
		// The model that is loaded comes before the default one.
		await pushLive(page, { models: models({ [QWEN]: 'loaded' }) });
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
		await send(page, 'שאלה שנייה');
		await expect(answers(page).last()).toContainText('שלום! זו תשובה לדוגמה.');
		expect(asked.loads).toEqual([GEMMA]);
	});

	test('a load that fails leaves the picker without a model, and no other model loads in its place', async ({ page }) => {
		const asked = watch(page);
		await openChat(page, {});
		await page.route('**/models/load', (route) => route.fulfill({ status: 500, json: { error: { message: 'The model did not load.', type: 'server_error', spark_edge_code: 'SE-LOAD-FAILED' } } }));
		await chip(page).click();
		await picker(page).locator(`[data-model="${GEMMA}"]`).click();
		await expect(page.locator('.toast')).toBeVisible();
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await send(page, 'שאלה');
		await expect(picker(page)).toBeVisible();
		expect(asked.loads).toEqual([GEMMA]);
		expect((await state(page)).requests).toEqual([]);
	});

	test('the picker follows a model that loads and unloads elsewhere', async ({ page }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
		await pushLive(page, { models: models({ [GEMMA]: 'loading' }) });
		await expect(chip(page)).toContainText('טוען:');
		await expect(chip(page)).toContainText('Gemma 3 12B');
		// While a model loads, the button stops the load.
		await expect(eject(page)).toBeEnabled();
		await expect(eject(page)).toHaveAccessibleName('עצירת הטעינה של Gemma 3 12B');
		await pushLive(page, { models: models({ [GEMMA]: 'loaded' }) });
		await expect(eject(page)).toHaveAccessibleName('פריקת Gemma 3 12B');
		await expect(chip(page)).toContainText('Gemma 3 12B');
		await pushLive(page, { models: models({}) });
		await expect(chip(page)).toHaveText('אין מודל טעון');
	});

	test('a model that left memory while the message was on its way is not loaded again, and the window offers to choose', async ({ page }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		await page.route('**/v1/chat/completions', async (route) => {
			await page.request.post('/api/test/live', { data: { models: models({}) } });
			await route.continue();
		});
		await send(page, 'שאלה');
		const dialog = page.getByRole('dialog', { name: 'צריך לבחור מודל' });
		await expect(dialog).toContainText('אין מודל טעון');
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await dialog.getByRole('button', { name: 'בחירת מודל' }).click();
		await expect(picker(page)).toBeVisible();
	});

	test('a loaded model in the library has a button for a new chat, before its star, and no other row has it', async ({ page }) => {
		const asked = watch(page);
		await openApp(page, 'models', { live: { models: models({}) } });
		const chat = page.locator('.mrow').getByRole('button', { name: /^שיחה חדשה עם/ });
		await expect(page.locator('.mrow').first()).toBeVisible();
		await expect(chat).toHaveCount(0);
		const row = page.locator('.mrow', { hasText: 'Gemma 3 12B' });
		const star = row.locator('.star-btn');
		const before = (await star.boundingBox())!;
		await row.getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(chat).toHaveCount(1);
		await expect(chat).toHaveAccessibleName('שיחה חדשה עם Gemma 3 12B');
		// On the right of the star, which did not move.
		const place = (await chat.boundingBox())!;
		const after = (await star.boundingBox())!;
		expect(Math.round(after.x)).toBe(Math.round(before.x));
		expect(place.x).toBeGreaterThanOrEqual(after.x + after.width - 1);
		await chat.click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(chip(page)).toContainText('Gemma 3 12B');
		expect(asked.loads).toEqual([GEMMA]);
	});
});

test.describe('stop and unload', () => {
	test('one press ends the answer, keeps its text and unloads the model', async ({ page }) => {
		const asked = watch(page);
		await openChat(page, { [QWEN]: 'loaded' });
		await expect(eject(page)).toHaveAccessibleName('פריקת Qwen3 30B A3B');
		await script(page, { delayMs: 120, reply: 'תשובה שנכתבת לאט '.repeat(12) });
		await send(page, 'כתוב לאט');
		await expect(answers(page)).toContainText('תשובה שנכתבת');
		await expect(eject(page)).toHaveAccessibleName('עצירה ופריקה של Qwen3 30B A3B');
		await expect(eject(page)).toBeEnabled();
		expect(await axe(page)).toEqual([]);
		await eject(page).click();
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await expect(eject(page)).toBeDisabled();
		await expect(answers(page).locator('.engine-card')).toContainText('נעצר');
		await expect(answers(page)).toContainText('תשובה שנכתבת');
		await expect(composer(page)).toBeFocused();
		expect(asked.unloads).toEqual([{ model: QWEN, wait: true }]);
		// Nothing brings the model back: no title, no reading ahead, no load.
		const { requests } = await state(page);
		await page.waitForTimeout(600);
		expect((await state(page)).requests).toHaveLength(requests.length);
		expect(asked.loads).toEqual([]);
		await expect(chip(page)).toHaveText('אין מודל טעון');
	});

	test('the answer of another window ends only after a question', async ({ page, context }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		const other = await context.newPage();
		await other.goto('/#/chat');
		await expect(chip(other)).toContainText('Qwen3 30B A3B');
		await script(page, { delayMs: 150, reply: 'תשובה ארוכה של החלון השני '.repeat(20) });
		await send(other, 'שאלה בחלון השני');
		await expect(answers(other)).toContainText('תשובה ארוכה');

		await eject(page).click();
		const question = page.getByRole('alertdialog', { name: 'המודל בשימוש עכשיו. לעצור ולפרוק?' });
		await expect(question).toContainText('Qwen3 30B A3B כותב עכשיו תשובה בחלון אחר');
		expect(await axe(page)).toEqual([]);
		await question.getByRole('button', { name: 'ביטול' }).click();
		await expect(question).toBeHidden();
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
		await expect(other.locator('.msg-ai.streaming')).toBeVisible();

		await eject(page).click();
		await question.getByRole('button', { name: 'לעצור ולפרוק' }).click();
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await expect(chip(other)).toHaveText('אין מודל טעון');
		await expect(other.locator('.msg-ai.streaming')).toHaveCount(0);
	});

	test('the button is part of the picker, works with the keyboard and stays in reach at 200% zoom', async ({ page }) => {
		for (const size of [{ width: 1280, height: 800 }, { width: 640, height: 360 }]) {
			await page.setViewportSize(size);
			await openChat(page, { [QWEN]: 'loaded' });
			const frame = (await page.locator('.model-actions').boundingBox())!;
			const button = (await eject(page).boundingBox())!;
			expect(button.x).toBeGreaterThanOrEqual(frame.x - 1);
			expect(button.x + button.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
			expect(button.width).toBeGreaterThanOrEqual(24);
			expect(button.height).toBeGreaterThanOrEqual(24);
			await expect(eject(page)).toBeInViewport({ ratio: 1 });
			await chip(page).focus();
			await page.keyboard.press('Tab');
			await expect(eject(page)).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(chip(page)).toHaveText('אין מודל טעון');
			await expect(composer(page)).toBeFocused();
		}
	});
});

test.describe('the way back to the conversation', () => {
	test('"Chats" in the rail and Alt+1 return to the conversation that was open, with the text that waits in the box', async ({ page }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		const id = await seed(page, 'שיחה פתוחה');
		await page.goto(`/#/chat/${id}`);
		await expect(answers(page)).toContainText('תשובה של שיחה פתוחה');
		await composer(page).fill('טיוטה שלא נשלחה');
		await page.locator('.composer input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('שורה') });
		await expect(page.locator('.composer')).toContainText('notes.txt');
		await rail(page, 'settings').click();
		await expect(page).toHaveURL(/#\/settings/);
		await rail(page, 'chat').click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${id}$`));
		await expect(answers(page)).toContainText('תשובה של שיחה פתוחה');
		await expect(composer(page)).toHaveValue('טיוטה שלא נשלחה');
		await expect(page.locator('.composer')).toContainText('notes.txt');
		await page.keyboard.press('Alt+2');
		await expect(page).toHaveURL(/#\/models/);
		await page.keyboard.press('Alt+1');
		await expect(page).toHaveURL(new RegExp(`#/chat/${id}$`));
		await expect(composer(page)).toHaveValue('טיוטה שלא נשלחה');
	});

	test('an answer that is written goes on while another screen is open', async ({ page }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		await script(page, { delayMs: 60, reply: 'תשובה שנכתבת גם כשמסך אחר פתוח, עד הסוף.' });
		await send(page, 'שאלה');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]+$/);
		const address = page.url();
		await rail(page, 'models').click();
		await expect(page).toHaveURL(/#\/models/);
		await rail(page, 'chat').click();
		await expect(page).toHaveURL(address);
		await expect(answers(page)).toContainText('עד הסוף.');
	});

	test('a new chat stays a new chat, and a deleted conversation is not a way back', async ({ page }) => {
		await openChat(page, { [QWEN]: 'loaded' });
		await composer(page).fill('התחלה של הודעה');
		await rail(page, 'models').click();
		await rail(page, 'chat').click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(composer(page)).toHaveValue('התחלה של הודעה');
		await composer(page).fill('');
		const id = await seed(page, 'שיחה שתימחק');
		await page.goto(`/#/chat/${id}`);
		await expect(answers(page)).toContainText('תשובה של שיחה שתימחק');
		// "New chat" still opens a new one.
		await page.getByRole('button', { name: /שיחה חדשה/ }).first().click();
		await expect(page).toHaveURL(/#\/chat$/);
		await page.goto(`/#/chat/${id}`);
		await expect(answers(page)).toContainText('תשובה של שיחה שתימחק');
		await rail(page, 'models').click();
		await page.request.delete(`/api/conversations/${id}`);
		await expect(rail(page, 'chat')).toHaveAttribute('href', '#/chat');
	});
});

test('showing another version of an answer does not move the conversation up the list', async ({ page }) => {
	const DAY = 24 * 60 * 60 * 1000;
	await openChat(page, { [QWEN]: 'loaded' });
	const old = await seed(page, 'שיחה ישנה', QWEN, Date.now() - 3 * DAY, 'גרסה שנייה');
	const recent = await seed(page, 'שיחה חדשה יותר', QWEN, Date.now() - DAY);
	const order = () => page.locator('[data-conv]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-conv')));
	await expect.poll(order).toEqual([recent, old]);
	await page.goto(`/#/chat/${old}`);
	const versions = answers(page).getByRole('group', { name: 'גרסאות של ההודעה' });
	await expect(versions).toContainText('2/2');
	const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().includes(old));
	await versions.getByRole('button', { name: 'הגרסה הקודמת' }).click();
	await expect(answers(page)).toContainText('תשובה של שיחה ישנה');
	expect((await saved).status()).toBe(200);
	await page.waitForTimeout(300);
	expect(await order()).toEqual([recent, old]);
	// The version that was shown is kept, and a new message does move the conversation.
	await page.reload();
	await expect(versions).toContainText('1/2');
	expect(await order()).toEqual([recent, old]);
	await send(page, 'הודעה חדשה');
	await expect.poll(order).toEqual([old, recent]);
});
