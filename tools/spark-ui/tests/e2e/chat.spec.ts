// Wave UI-4: the chat (the list, the messages, the message box, the inspector), Settings > Chat and the layout row
// of Appearance, against the test manager in server.mjs and the chat stand-in in chat-server.mjs.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, pushLive, said, type OpenOptions, wholeThinking } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

// Qwen3 is loaded and writing at 3.1 tokens a second; Gemma is off.
function loaded() {
	return {
		models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false },
		metrics: {
			models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, prompt_tokens_per_second: 40, drive_bytes_per_second: 182 * MB, engine: true, paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.58, cache_committed_bytes: 2.3 * GB, cache_limit_bytes: 2.3 * GB, resident_experts: 900, bytes_read: 1 } } },
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	};
}

const composer = (page: Page) => page.getByRole('textbox', { name: /^(הודעה|Message)$/ });
const answers = (page: Page) => page.locator('.msg-ai');
const userMessages = (page: Page) => page.locator('.msg-user');
const toast = (page: Page) => page.locator('.toast:not([inert])');
const sendButton = (page: Page) => page.locator('.send-btn');

async function script(page: Page, value: Record<string, unknown>) {
	await page.request.post('/api/test/chat', { data: value });
}

// The requests that write an answer: after one, the window also asks the engine to read ahead (n_predict 0).
const written = async (page: Page) => (await state(page)).requests.filter(({ body }) => body.n_predict !== 0);

async function state(page: Page) {
	return (await (await page.request.get('/api/test/chat')).json()) as {
		requests: { body: { messages: { role: string; content: unknown }[]; model: string; stream: boolean; continue_final_message?: boolean; [key: string]: unknown } }[];
		conversations: { id: string; name: string; messages: unknown[]; settings: Record<string, unknown> }[];
		trash: unknown[];
		backups: { name: string; items: { conv: { id: string }; messages: unknown[] }[] }[];
	};
}

async function openChat(page: Page, options: OpenOptions = {}, route = 'chat') {
	await openApp(page, route, { live: loaded(), ...options });
	await expect(composer(page)).toBeVisible();
}

async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}

// A conversation stored before the page opens, with one question and one answer.
// The database of the old UI in this browser, with one conversation "old-1" and these messages under its root.
async function oldDatabase(page: Page, messages: Record<string, unknown>[], current = 'm2') {
	await page.evaluate(
		async ({ messages, current }) => {
			await new Promise<void>((resolve, reject) => {
				const request = indexedDB.open('LlamaUi', 1);
				request.onupgradeneeded = () => {
					request.result.createObjectStore('conversations', { keyPath: 'id' });
					request.result.createObjectStore('messages', { keyPath: 'id' });
				};
				request.onsuccess = () => {
					const db = request.result;
					const tx = db.transaction(['conversations', 'messages'], 'readwrite');
					tx.objectStore('conversations').put({ id: 'old-1', name: 'שיחה מהממשק הקודם', lastModified: Date.now() - 1000, currNode: current });
					tx.objectStore('messages').put({ id: 'root', convId: 'old-1', type: 'root', role: 'system', content: '', parent: null, children: ['m1'], timestamp: 1 });
					for (const message of messages) tx.objectStore('messages').put({ ...message, convId: 'old-1' });
					tx.oncomplete = () => {
						db.close();
						resolve();
					};
					tx.onerror = () => reject(tx.error);
				};
				request.onerror = () => reject(request.error);
			});
		},
		{ messages, current }
	);
}

async function seed(page: Page, name: string, question = 'שאלה', answer = 'תשובה', extra: Record<string, unknown> = {}) {
	const user = { id: `u${Math.random().toString(16).slice(2, 10)}`, parent: null, children: [] as string[], role: 'user', content: question, created_at: Date.now() };
	const reply = { id: `a${Math.random().toString(16).slice(2, 10)}`, parent: user.id, children: [], role: 'assistant', content: answer, model: 'qwen3-30b-a3b', created_at: Date.now(), finish: 'stop', timings: { predicted_n: 20, predicted_per_second: 3.1, prompt_n: 30, cache_n: 10 } };
	user.children.push(reply.id);
	const response = await page.request.post('/api/conversations', { data: { name, model: 'qwen3-30b-a3b', settings: {}, messages: [user, reply], current: reply.id, ...extra } });
	return ((await response.json()) as { id: string }).id;
}

test.describe('writing and answers', () => {
	test('a new chat sends a message and shows the answer as it is written', async ({ page }) => {
		await openChat(page);
		await expect(page.getByRole('heading', { name: 'במה נעבוד היום?' })).toBeVisible();
		// The model is in the head, so the screen has no text about it.
		await expect(page.locator('.chat-head .model-chip')).toContainText('Qwen3 30B A3B');
		await expect(page.locator('.new-chat p')).toHaveCount(0);
		// A suggestion fills the message box, it does not send.
		const choices = page.locator('[data-starter]');
		await expect(choices).toHaveCount(3);
		const id = await choices.first().getAttribute('data-starter');
		const catalog: string[][] = JSON.parse(readFileSync(new URL('../../src/lib/features/chat/starter-catalog.json', import.meta.url), 'utf8'));
		const suggestion = catalog.find((item) => item[0] === id)!;
		expect(suggestion[2]).toBe('none');
		const [title, details] = [suggestion[4]!, suggestion[5]!];
		await expect(choices.first()).toHaveAccessibleName(details === ' ' ? `${title}…` : details === '\n' ? `${title}:` : title);
		await choices.first().click();
		await expect(composer(page)).toHaveValue(details === ' ' ? `${title} ` : details === '\n' ? `${title}:\n` : `${title}. ${details}`);
		expect((await state(page)).requests).toHaveLength(0);
		await send(page, 'מה שלומך היום?');
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]+$/);
		await expect(userMessages(page)).toHaveText('מה שלומך היום?');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		await expect(answers(page).locator('.engine-card')).toContainText('12.5 טוקנים/שנ׳');
		await expect(page.locator('.conv[aria-current="true"]')).toContainText('מה שלומך היום?');
		await expect(page).toHaveTitle(/מה שלומך היום\?/);
		// The ring in the message box says how full the context is.
		await expect(page.locator('.context-ring')).toHaveAttribute('data-tip', /מתוך 32\.8K/);
		const sent = await state(page);
		expect(sent.requests[0]?.body.stream).toBe(true);
		expect(sent.requests[0]?.body.model).toBe('qwen3-30b-a3b');
		expect(sent.requests[0]?.body.messages.at(-1)).toEqual({ role: 'user', content: expect.stringMatching(/^מה שלומך היום\?\n<now>[^<]+<\/now>$/) });
		await expect.poll(async () => (await state(page)).conversations[0]?.messages.length).toBe(2);
	});

	test('stops an answer, and the continue button writes on from the same point', async ({ page }) => {
		await openChat(page);
		await script(page, { delayMs: 120, reply: 'תשובה ארוכה מאוד שנכתבת לאט לאט, מילה אחרי מילה, עד שעוצרים אותה.' });
		await send(page, 'כתוב משהו ארוך');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		await expect(page.locator('.gen-status')).toContainText('כותב');
		await expect(page.locator('.engine-strip [data-strip="speed"]')).toBeVisible();
		await expect(sendButton(page)).toHaveAccessibleName('עצירה');
		await sendButton(page).click();
		await expect(answers(page).locator('.engine-card')).toContainText('נעצר');
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await script(page, { delayMs: 5 });
		await answers(page).getByRole('button', { name: 'המשך' }).click();
		await expect(answers(page)).toContainText('והמשך.');
		expect((await written(page)).at(-1)?.body.continue_final_message).toBe(true);
	});

	test('Esc in the message box stops the answer', async ({ page }) => {
		await openChat(page);
		await script(page, { delayMs: 150 });
		await send(page, 'שאלה');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		await composer(page).press('Escape');
		await expect(answers(page).locator('.engine-card')).toContainText('נעצר');
	});

	test('a new answer is a version next to the old one', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		await script(page, { reply: 'תשובה שנייה.' });
		await answers(page).getByRole('button', { name: 'יצירה מחדש' }).click();
		await expect(answers(page)).toContainText('תשובה שנייה.');
		const versions = answers(page).getByRole('group', { name: 'גרסאות של ההודעה' });
		await expect(versions).toContainText('2/2');
		await versions.getByRole('button', { name: 'הגרסה הקודמת' }).click();
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		await expect(versions).toContainText('1/2');
	});

	test('editing a message: a new version, a save without sending, and a question before leaving', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה ראשונה');
		await expect(answers(page)).toContainText('שלום!');
		await userMessages(page).hover();
		await userMessages(page).getByRole('button', { name: 'עריכה' }).click();
		const editor = page.getByRole('textbox', { name: 'עריכת ההודעה' });
		await editor.fill('שאלה מתוקנת');
		await editor.press('Escape');
		await expect(page.getByText('לבטל את השינויים?')).toBeVisible();
		await page.getByRole('button', { name: 'המשך עריכה' }).click();
		await expect(editor).toHaveValue('שאלה מתוקנת');
		await script(page, { reply: 'תשובה לשאלה המתוקנת.' });
		await userMessages(page).getByRole('button', { name: 'שליחה', exact: true }).click();
		await expect(userMessages(page)).toContainText('שאלה מתוקנת');
		await expect(answers(page)).toContainText('תשובה לשאלה המתוקנת.');
		await expect(userMessages(page).getByRole('group', { name: 'גרסאות של ההודעה' })).toContainText('2/2');
		// Save without sending changes the message in place, with no new answer.
		await userMessages(page).getByRole('button', { name: 'עריכה' }).click();
		await editor.fill('שאלה מתוקנת שוב');
		await page.getByRole('button', { name: 'שמירה בלי שליחה' }).click();
		await expect(userMessages(page)).toContainText('שאלה מתוקנת שוב');
		expect(await written(page)).toHaveLength(2);
	});

	test('the thinking shows while it is written and folds when the answer starts', async ({ page }) => {
		await openChat(page);
		await wholeThinking(page);
		await script(page, { reasoning: 'צריך לחשוב על זה רגע לפני שעונים.', delayMs: 60 });
		await send(page, 'שאלה קשה');
		const think = answers(page).locator('.think');
		await expect(think).toHaveAccessibleName('מהלך החשיבה');
		await expect(page.locator('.gen-status [role="status"]')).toHaveText('חושב...');
		await expect(page.getByRole('button', { name: 'סיים חשיבה' })).toHaveCount(1);
		await expect(think).toHaveAttribute('aria-expanded', 'true');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
		await expect(think).toHaveAttribute('aria-expanded', 'false');
		await expect(think).toHaveAccessibleName(/חשב/);
		await expect(page.getByRole('button', { name: 'סיים חשיבה' })).toHaveCount(0);
		await think.click();
		await expect(answers(page).locator('.think-body')).toContainText('צריך לחשוב על זה רגע');
	});

	test('the composer announces each phase once and sends the end reasoning command', async ({ page }) => {
		await openChat(page);
		await script(page, { delayMs: 65, chunk: 5, reasoning: 'מהלך בדיקה ארוך '.repeat(16), reply: 'תשובה סופית קצרה' });
		const status = page.locator('.gen-status [role="status"]');
		await status.evaluate((element) => {
			const phases: string[] = [];
			const observe = () => {
				const phase = element.textContent?.trim();
				if (phase) phases.push(phase);
				element.dataset.phases = JSON.stringify(phases);
			};
			new MutationObserver(observe).observe(element, { subtree: true, childList: true, characterData: true });
		});
		await send(page, 'תחשוב רגע');
		const button = page.getByRole('button', { name: 'סיים חשיבה' });
		await expect(button).toBeVisible();
		const control = page.waitForRequest('**/v1/chat/completions/control');
		await button.click();
		expect((await control).postDataJSON()).toMatchObject({ action: 'reasoning_end', model: 'qwen3-30b-a3b' });
		await expect(answers(page)).toContainText('תשובה סופית קצרה', { timeout: 15_000 });
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		const phases: string[] = JSON.parse((await status.getAttribute('data-phases')) ?? '[]');
		expect(phases.filter((phase) => phase === 'חושב...')).toHaveLength(1);
		expect(phases.filter((phase) => phase === 'כותב תשובה')).toHaveLength(1);
		expect(phases.indexOf('חושב...')).toBeLessThan(phases.indexOf('כותב תשובה'));
	});

	test('the writing count includes the reasoning already streamed', async ({ page }) => {
		await openChat(page);
		// The answer waits after 20 pieces of thinking and 5 of the reply, until the count was read.
		await script(page, { reasoning: 'א'.repeat(40), reply: 'ב'.repeat(20), chunk: 2, delayMs: 15, holdAt: 25 });
		await send(page, 'תחשוב ותענה');
		await expect(page.locator('.gen-status')).toContainText(/כותב.*(?:2[1-9]|30) טוקנים/);
		await script(page, { holdAt: null });
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
	});

	test('a model that cannot turn thinking off says so under the slider, with the info icon of the design system', async ({ page }) => {
		await page.route('**/props?*', async (route) => {
			const response = await route.fetch();
			const body = (await response.json()) as Record<string, unknown>;
			await route.fulfill({ response, json: { ...body, chat_template_caps: { supports_thinking: true, supports_thinking_toggle: false } } });
		});
		await openChat(page);
		await page.getByRole('button', { name: /^חשיבה:/ }).click();
		const note = page.getByRole('dialog').locator('.notes p');
		await expect(note).toContainText('לא אומן');
		await expect(note.locator('svg.i')).toHaveCount(1);
		await expect(note).not.toContainText('\u24d8');
	});

	test('a time budget waits for the first thinking token and sends one control request', async ({ page }) => {
		await openChat(page);
		await page.request.post('/api/ui-preferences', { data: { values: { chat: { reasoning: 'low', reasoningUnit: 'time', reasoningLowSeconds: 1 } } } });
		await page.reload();
		await expect(composer(page)).toBeVisible();
		await script(page, { firstDelayMs: 3400, reasoning: 'א'.repeat(32), reply: 'תשובה', chunk: 2, delayMs: 160 });
		const control: number[] = [];
		page.on('request', (request) => {
			if (request.url().endsWith('/v1/chat/completions/control')) control.push(Date.now());
		});
		const request = page.waitForRequest((next) => next.url().endsWith('/v1/chat/completions') && next.method() === 'POST');
		await send(page, 'חשוב ואז תענה');
		const body = (await request).postDataJSON();
		const asked = Date.now();
		expect(body).toMatchObject({ reasoning_control: true, thinking_budget_tokens: -1 });
		await expect(page.locator('.gen-status')).toContainText('חושב');
		await expect.poll(() => control.length).toBe(1);
		// The second of the budget begins with the first token, which comes after 3.4 seconds, and not with the request.
		expect(control[0]! - asked).toBeGreaterThan(3400);
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		expect(control).toHaveLength(1);
	});

	test('an engine error keeps the text, tells what happened and offers a retry', async ({ page }) => {
		await openChat(page);
		await script(page, { error: 'out of memory while decoding' });
		await send(page, 'שאלה');
		const dialog = page.getByRole('dialog', { name: 'התשובה נעצרה בגלל שגיאה' });
		await expect(dialog).toContainText('out of memory while decoding');
		await expect(dialog).toContainText('Qwen3 30B A3B');
		await script(page, { error: null });
		await dialog.getByRole('button', { name: 'ניסיון חוזר' }).click();
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.');
	});

	test('a model that cannot answer says so, and offers to choose another', async ({ page }) => {
		await openChat(page);
		await script(page, { status: 404, error: 'model not found' });
		await send(page, 'שאלה');
		const dialog = page.getByRole('dialog', { name: 'המודל לא זמין' });
		await expect(dialog).toContainText('Qwen3 30B A3B');
		await dialog.getByRole('button', { name: 'בחירת מודל' }).click();
		await expect(page.getByRole('dialog', { name: 'בחירת מודל לשיחה' })).toBeVisible();
	});

	test('choosing a model that is off loads it', async ({ page }) => {
		await openChat(page);
		await page.locator('.chat-head .model-chip').click();
		const menu = page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });
		await expect(menu.locator('.pill-live')).toHaveText(['טעון']);
		await expect(menu.locator('.hex-tile.live')).toHaveCount(0);
		await menu.locator('[data-model="gemma-3-12b"]').click();
		await expect(said(page)).toContainText('טוען את Gemma 3 12B');
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma 3 12B');
	});

	test('the answer that was writing comes back after the page reloads', async ({ page }) => {
		await openChat(page);
		// The engine waits in the middle, so a slow computer reloads before the answer ends too.
		await script(page, { delayMs: 90, holdAt: 4, reply: 'תשובה שממשיכה להיכתב גם כשהחלון נטען מחדש, עד הסוף.' });
		await send(page, 'שאלה');
		// The place of the answer shows before the engine has the question, and only its first words mean that it is written there.
		await expect(page.locator('.msg-ai.streaming')).toContainText('תשובה');
		await page.reload();
		await expect(answers(page)).toContainText('תשובה');
		await script(page, { holdAt: null });
		await expect(answers(page)).toContainText('תשובה שממשיכה להיכתב גם כשהחלון נטען מחדש, עד הסוף.', { timeout: 20_000 });
		await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
		await expect(answers(page).locator('.engine-card')).toContainText('12.5 טוקנים/שנ׳');
	});

	test('an answer the engine no longer has is marked as stopped, and can be written again', async ({ page }) => {
		await openChat(page);
		await script(page, { delayMs: 200, reply: 'תשובה שלא תגיע לסוף, כי המנוע הופעל מחדש באמצע.' });
		await send(page, 'שאלה');
		// The place of the answer shows before the engine has the question, and only its first words mean that it is written there.
		await expect(page.locator('.msg-ai.streaming')).toContainText('תשובה');
		// The window closes first. An answer that breaks in an open window ends in another way.
		const address = page.url();
		await page.goto('about:blank');
		await script(page, { forget: true });
		await page.goto(address);
		await expect(answers(page)).toContainText('נעצר');
		await script(page, { reply: 'עכשיו עד הסוף.', delayMs: 5 });
		await answers(page).getByRole('button', { name: 'יצירה מחדש' }).click();
		await expect(answers(page)).toContainText('עכשיו עד הסוף.');
	});
});

test.describe('files and code', () => {
	test('attaches a text file and a picture, and sends them with the message', async ({ page }) => {
		await openChat(page);
		const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
		await page.locator('.composer input[type=file]').setInputFiles([
			{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the notes of the meeting') },
			{ name: 'dot.png', mimeType: 'image/png', buffer: png }
		]);
		const files = page.getByRole('list', { name: 'קבצים מצורפים' });
		await expect(files.getByRole('listitem')).toHaveCount(2);
		await expect(files).toContainText('notes.txt');
		await send(page, 'סכם');
		await expect(answers(page)).toContainText('שלום!');
		const last = (await state(page)).requests[0]?.body.messages.at(-1);
		const parts = last?.content as { type: string; text?: string; image_url?: { url: string } }[];
		expect(parts.some((part) => part.type === 'text' && part.text?.includes('the notes of the meeting'))).toBe(true);
		expect(parts.some((part) => part.type === 'image_url' && part.image_url?.url.startsWith('data:image/png;base64,'))).toBe(true);
		// A click on the picture opens it beside the conversation.
		await userMessages(page).getByRole('button', { name: 'תצוגה של dot.png' }).click();
		await expect(page.locator('.side-panel').getByRole('img', { name: 'dot.png' })).toBeVisible();
	});

	test('a long paste becomes a file', async ({ page }) => {
		await openChat(page);
		await composer(page).focus();
		await composer(page).evaluate((element) => {
			const data = new DataTransfer();
			data.setData('text/plain', 'שורה ארוכה. '.repeat(300));
			element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
		});
		await expect(said(page)).toContainText('הטקסט הארוך צורף כקובץ');
		await expect(page.getByRole('list', { name: 'קבצים מצורפים' })).toContainText('טקסט מודבק 1.txt');
		await expect(composer(page)).toHaveValue('');
	});

	test('a file the model cannot read is refused with the reason', async ({ page }) => {
		await openChat(page);
		await page.locator('.composer input[type=file]').setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.from('') });
		await expect(toast(page)).toContainText('הקובץ "empty.txt" ריק');
	});

	test('code blocks copy, HTML shows as a page in a closed frame, and diagrams draw', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openChat(page);
		await script(page, { chunk: 40, reply: 'הנה דוגמה:\n\n```html\n<b>שלום</b>\n```\n\n```mermaid\ngraph TD\n  A[התחלה] --> B[סוף]\n```\n\nוסוף.' });
		await send(page, 'דוגמה');
		await expect(answers(page)).toContainText('וסוף.');
		const block = answers(page).locator('.codeblock').first();
		await expect(block).toContainText('html');
		await block.getByRole('button', { name: 'העתקה' }).click();
		await expect(said(page)).toContainText('הקוד הועתק.');
		expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('<b>שלום</b>');
		// The page shows inside the message in place of its code.
		await expect(block.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('b')).toHaveText('שלום');
		await block.getByRole('button', { name: 'מסך מלא' }).click();
		const preview = page.getByRole('dialog', { name: 'תצוגה מקדימה' });
		await expect(preview.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(preview).toContainText('אין לו גישה לתוכנה');
		await preview.getByRole('button', { name: 'סגירה' }).click();
		await expect(answers(page).locator('.diagram-art svg')).toBeVisible();
		await answers(page).getByRole('button', { name: 'התרשים במסך מלא' }).click();
		await expect(page.getByRole('dialog', { name: 'תרשים Mermaid' }).locator('svg').first()).toBeVisible();
	});
});

test.describe('the list of conversations', () => {
	test('renames, pins and moves to the recycle bin with an undo', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await seed(page, 'תכנון זיכרון');
		await seed(page, 'סיכום מסמך');
		await page.goto('/#/chat');
		const item = page.locator('.conv-row').filter({ hasText: 'סיכום מסמך' });
		await expect(item).toBeVisible();
		await item.hover();
		await item.getByRole('button', { name: 'פעולות על "סיכום מסמך"' }).click();
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		const field = page.getByRole('textbox', { name: 'שם חדש לשיחה' });
		await field.fill('סיכום המאמר');
		await field.press('Enter');
		await expect(page.locator('.conv-row').filter({ hasText: 'סיכום המאמר' })).toBeVisible();

		const renamed = page.locator('.conv-row').filter({ hasText: 'סיכום המאמר' });
		await renamed.hover();
		await renamed.getByRole('button', { name: 'פעולות על "סיכום המאמר"' }).click();
		await page.getByRole('menuitem', { name: 'הצמדה' }).click();
		await expect(said(page)).toContainText('השיחה הוצמדה');
		await expect(page.locator('.conv-list')).toContainText('מוצמדות');

		const other = page.locator('.conv-row').filter({ hasText: 'תכנון זיכרון' });
		await other.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'העברה לסל המחזור' }).click();
		await expect(toast(page)).toContainText('השיחה הועברה לסל המחזור.');
		await expect(page.locator('.conv-row').filter({ hasText: 'תכנון זיכרון' })).toHaveCount(0);
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(page.locator('.conv-row').filter({ hasText: 'תכנון זיכרון' })).toBeVisible();
		expect((await state(page)).trash).toHaveLength(0);
	});

	test('searches titles and messages, and marks what it found', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await seed(page, 'מתכון לעוגה', 'איך מכינים עוגת בננה?', 'מערבבים בננה, קמח וביצים.');
		await seed(page, 'תכנון טיול', 'לאן לטייל בצפון?', 'לגליל העליון.');
		await page.goto('/#/chat');
		await expect(page.locator('.conv-row')).toHaveCount(2);
		await page.getByRole('button', { name: 'חיפוש בשיחות' }).click();
		const dialog = page.getByRole('dialog', { name: 'חיפוש ופקודות' });
		const field = dialog.getByRole('combobox');
		await expect(field).toBeFocused();
		// Without a search: the newest conversations, and nothing else.
		await expect(dialog.getByRole('option')).toHaveCount(2);
		await field.fill('בננה');
		await expect(dialog.getByRole('option')).toHaveCount(1);
		await expect(dialog.getByRole('option')).toContainText('מתכון לעוגה');
		await expect(dialog.locator('.snip mark').first()).toHaveText('בננה');
		expect(await axe(page)).toEqual([]);
		await field.fill('מדבר');
		await expect(dialog).toContainText('לא נמצאו שיחות עם "מדבר"');
		await field.fill('בננה');
		await expect(dialog.getByRole('option')).toHaveCount(1);
		await page.keyboard.press('Enter');
		await expect(dialog).toHaveCount(0);
		await expect(answers(page)).toContainText('מערבבים בננה');
	});

	test('one search window: Ctrl+K looks in everything, with a few conversations and a row that opens the rest', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		// More conversations than the list of the newest ones, and the word is only in their messages.
		for (let index = 0; index < 9; index++) await seed(page, `שיחה ${index}`, 'שאלה', `הגדרות של ענן מספר ${index}`);
		await page.goto('/#/chat');
		await expect(page.locator('.conv-row')).toHaveCount(9);
		await page.keyboard.press('Control+k');
		const dialog = page.getByRole('dialog', { name: 'חיפוש ופקודות' });
		const field = dialog.getByRole('combobox');
		await field.fill('הגדרות');
		// Commands and places answer together with the conversations.
		await expect(dialog.getByRole('option').filter({ hasText: 'הגדרות של ענן' })).toHaveCount(6);
		await expect(dialog.getByRole('group').first()).toBeVisible();
		expect(await dialog.getByRole('group').count()).toBeGreaterThan(1);
		const more = dialog.getByRole('option').filter({ hasText: 'כל השיחות שנמצאו (9)' });
		await more.click();
		await expect(dialog.getByRole('option')).toHaveCount(9);
		await expect(dialog.getByRole('radio', { name: 'שיחות' }).or(dialog.getByRole('button', { name: 'שיחות', exact: true }))).toBeVisible();
		await expect(field).toBeFocused();
		await expect(field).toHaveValue('הגדרות');
		// The next Ctrl+K starts with everything again.
		await page.keyboard.press('Escape');
		await page.keyboard.press('Control+k');
		await expect(field).toHaveValue('');
		await expect(dialog.getByRole('group')).not.toHaveCount(1);
	});

	test('closing search during a streamed answer cancels stale results and restores list scroll and focus', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		for (let index = 0; index < 26; index++) await seed(page, `שיחת בדיקה ${index}`);
		await page.goto('/#/chat');
		await script(page, { delayMs: 150, reply: 'תשובה ארוכה '.repeat(90) });
		await send(page, 'כתוב לאט');
		await expect(sendButton(page)).toHaveAccessibleName('עצירה');
		const list = page.locator('.conv-scroll');
		await expect(page.locator('.conv-row')).toHaveCount(27);
		const scroll = await list.evaluate((element) => (element.scrollTop = 245, element.scrollTop));
		expect(scroll).toBeGreaterThan(0);

		const openSearch = page.getByRole('button', { name: 'חיפוש בשיחות' });
		const field = page.getByRole('combobox', { name: 'חיפוש ופקודות' });
		await expect(field).toHaveCount(0);
		await openSearch.focus();
		await openSearch.press('Enter');
		await expect(field).toBeFocused();

		const requested = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const finished = Promise.withResolvers<void>();
		await page.route(/\/api\/conversations\?q=/, async (route) => {
			const response = await route.fetch();
			requested.resolve();
			await release.promise;
			try {
				await route.fulfill({ response });
			} catch {
				// The page may have closed the request before the manager answered.
			} finally {
				finished.resolve();
			}
		});
		await field.fill('שיחת בדיקה');
		await requested.promise;
		await field.press('Escape');
		await expect(openSearch).toBeFocused();
		await expect(field).toHaveCount(0);
		release.resolve();
		await finished.promise;
		await expect(page.locator('.palette')).toHaveCount(0);
		expect(await list.evaluate((element) => element.scrollTop)).toBe(scroll);
		await expect(sendButton(page)).toHaveAccessibleName('עצירה');
		await sendButton(page).click();
	});

	test('the palette lists the conversations, and a conversation deleted elsewhere closes', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		const id = await seed(page, 'שיחה בלוח הפקודות');
		await page.goto('/#/chat');
		await expect(page.locator('.conv-row')).toHaveCount(1);
		await page.keyboard.press('Control+k');
		await page.getByRole('option', { name: /שיחה בלוח הפקודות/ }).click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${id}$`));
		await expect(answers(page)).toContainText('תשובה');
		// Another window moves it to the recycle bin: this window follows.
		await page.request.delete(`/api/conversations/${id}`);
		await expect(page.locator('.conv-row')).toHaveCount(0);
		await expect(page.getByRole('heading', { name: 'במה נעבוד היום?' })).toBeVisible();
	});

	test('an address of a conversation that does not exist says so', async ({ page }) => {
		await openChat(page, {}, 'chat/0123456789abcdef0123456789abcdef');
		await expect(toast(page)).toContainText('השיחה הזו לא נמצאה');
		await expect(page).toHaveURL(/#\/chat$/);
	});

	test('the conversations of the old UI move over once, after a backup, and the old copy stays', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await oldDatabase(page, [
			{ id: 'm1', type: 'text', role: 'user', content: 'שאלה ישנה', parent: 'root', children: ['m2'], timestamp: 2 },
			{ id: 'm2', type: 'text', role: 'assistant', content: 'תשובה ישנה', parent: 'm1', children: [], timestamp: 3, model: 'qwen3-30b-a3b' }
		]);
		await page.goto('/#/chat');
		await expect(toast(page)).toContainText('שיחה אחת ו-2 הודעות מהממשק הקודם נמצאות כאן, כמו במקור');
		const backups = (await state(page)).backups;
		expect(backups.map((backup) => backup.items.map((item) => [item.conv.id, item.messages.length]))).toEqual([[['old-1', 3]]]);
		await page.locator('.conv-row').filter({ hasText: 'שיחה מהממשק הקודם' }).click();
		await expect(userMessages(page)).toHaveText('שאלה ישנה');
		await expect(answers(page)).toContainText('תשובה ישנה');
		// Opening the chat again does not import twice.
		await page.reload();
		await expect(page.locator('.conv-row')).toHaveCount(1);
		const ui = (await (await page.request.get('/api/ui-preferences')).json()) as { values: { chatImport?: { conversations: number; messages: number; expectedMessages: number; version: number } } };
		expect(ui.values.chatImport).toMatchObject({ conversations: 1, messages: 2, expectedMessages: 2, version: 2 });
		expect((await state(page)).backups).toHaveLength(1);
		expect(await page.evaluate(async () => (await indexedDB.databases()).some((db) => db.name === 'LlamaUi'))).toBe(true);
	});

	test('at the switch, what was written in the old UI after the first import is added to its conversation', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		// The import of wave UI-4 brought the first question and answer.
		const first = { id: 'm1', parent: null, children: ['m2'], role: 'user', content: 'שאלה ישנה', created_at: 2 };
		const answer = { id: 'm2', parent: 'm1', children: [], role: 'assistant', content: 'תשובה ישנה', created_at: 3, model: 'qwen3-30b-a3b' };
		await page.request.post('/api/conversations', { data: { id: 'old-1', name: 'שיחה מהממשק הקודם', model: 'qwen3-30b-a3b', settings: {}, messages: [first, answer], current: 'm2', created_at: 2, updated_at: 3 } });
		await page.request.post('/api/ui-preferences', { data: { values: { chatImport: { at: 1, conversations: 1, messages: 2, expectedConversations: 1, expectedMessages: 2, failed: 0 } } } });
		// Then the old UI went on with the same conversation.
		await oldDatabase(page, [
			{ id: 'm1', type: 'text', role: 'user', content: 'שאלה ישנה', parent: 'root', children: ['m2'], timestamp: 2 },
			{ id: 'm2', type: 'text', role: 'assistant', content: 'תשובה ישנה', parent: 'm1', children: ['m3'], timestamp: 3, model: 'qwen3-30b-a3b' },
			{ id: 'm3', type: 'text', role: 'user', content: 'עוד שאלה מהממשק הישן', parent: 'm2', children: ['m4'], timestamp: 4 },
			{ id: 'm4', type: 'text', role: 'assistant', content: 'עוד תשובה מהממשק הישן', parent: 'm3', children: [], timestamp: 5, model: 'qwen3-30b-a3b' }
		], 'm4');
		await page.goto('/#/chat');
		await expect(toast(page)).toContainText('שיחה אחת ו-4 הודעות מהממשק הקודם נמצאות כאן, כמו במקור');
		const stored = (await state(page)).conversations;
		expect(stored).toHaveLength(1);
		expect(stored[0]?.messages.map((message) => (message as { id: string }).id)).toEqual(['m1', 'm2', 'm3', 'm4']);
		expect((stored[0]?.messages[1] as { children: string[] }).children).toEqual(['m3']);
		await page.locator('.conv-row').filter({ hasText: 'שיחה מהממשק הקודם' }).click();
		await expect(userMessages(page)).toHaveText(['שאלה ישנה', 'עוד שאלה מהממשק הישן']);
		await expect(answers(page).last()).toContainText('עוד תשובה מהממשק הישן');
		expect((await state(page)).backups).toHaveLength(1);
	});

	test('the import does not start when the backup fails', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await page.route('**/api/legacy-ui/backup**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Spark Edge could not write the backup.' }) }));
		await oldDatabase(page, [{ id: 'm1', type: 'text', role: 'user', content: 'שאלה ישנה', parent: 'root', children: [], timestamp: 2 }]);
		await page.goto('/#/chat');
		await expect(toast(page)).toContainText('ההעברה מהממשק הקודם לא הצליחה');
		expect((await state(page)).conversations).toHaveLength(0);
		const ui = (await (await page.request.get('/api/ui-preferences')).json()) as { values: { chatImport?: unknown } };
		expect(ui.values.chatImport ?? null).toBeNull();
	});
});

test.describe('settings of the conversation and of the chat', () => {
	test('the speed shows next to the model also while the answer is written', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		await script(page, { reply: 'ב'.repeat(20), chunk: 2, delayMs: 15, holdAt: 5 });
		await send(page, 'תענה');
		await expect(page.locator('.gen-status')).toContainText('כותב');
		const inspector = page.getByRole('complementary', { name: 'הגדרות השיחה' });
		await expect(inspector.getByText('מהירות כתיבה', { exact: true })).toBeVisible();
		await expect(sendButton(page)).toHaveAccessibleName('עצירה');
		await script(page, { holdAt: null });
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await expect(inspector.getByText('מהירות כתיבה', { exact: true })).toBeVisible();
	});

	test('the inspector changes this conversation only', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		const inspector = page.getByRole('complementary', { name: 'הגדרות השיחה' });
		const system = inspector.getByRole('textbox', { name: 'הנחיה לשיחה הזו' });
		await system.fill('עונים בקצרה.');
		await system.blur();
		await expect.poll(async () => (await state(page)).conversations[0]?.settings.systemPrompt).toBe('עונים בקצרה.');
		await answers(page).getByRole('button', { name: 'יצירה מחדש' }).click();
		await expect(answers(page).getByRole('group', { name: 'גרסאות של ההודעה' })).toContainText('2/2');
		expect((await state(page)).requests.at(-1)?.body.messages[0]).toEqual({ role: 'system', content: expect.stringMatching(/^עונים בקצרה\.\n\nYou are /) });
		// A group that was closed stays closed the next time, and says how many settings in it changed.
		await inspector.locator('[data-group="model"] summary').click();
		await inspector.locator('[data-group="system"] summary').click();
		await expect(inspector.locator('[data-group="system"] summary')).toContainText('שינוי אחד');
		await page.reload();
		await expect(inspector.locator('[data-group="system"] summary')).toContainText('שינוי אחד');
		await expect(inspector.getByText('מהירות כתיבה', { exact: true })).toBeHidden();
		await expect(system).toBeHidden();
		await inspector.locator('[data-group="system"] summary').click();
		await inspector.locator('[data-group="system"]').getByRole('button', { name: 'חזרה לברירת המחדל שבהגדרות' }).click();
		await expect(system).toHaveValue('');
		await expect(system).toHaveAccessibleDescription(/הערך עכשיו: מההגדרות$/);
		// The inspector closes and opens from the head of the chat.
		await page.locator('.chat-head [data-toggle="inspector"]').click();
		await expect(page.locator('.chat')).toHaveClass(/insp-closed/);
		await page.locator('.chat-head').getByRole('button', { name: 'הגדרות השיחה' }).click();
		await expect(page.locator('.chat')).not.toHaveClass(/insp-closed/);
	});

	test('what an older version saved in a conversation is an unsaved change of the profile, and leaves only when it is asked to', async ({ page }) => {
		await openApp(page, 'models', { live: loaded(), level: 'developer' });
		const settings = { systemPrompt: 'בקצרה', temperature: 0.4, max_tokens: 16384, reasoning: 'low', json_schema: '{"type":"object"}', dry_multiplier: 0.7 };
		const id = await seed(page, 'הגדרות שמורות', 'שאלה', 'תשובה', { settings });
		await page.goto(`/#/chat/${id}`);
		const panel = page.getByRole('complementary', { name: 'הגדרות השיחה' });
		await expect(panel.locator('.unsaved')).toContainText('2 שינויים לא נשמרו');
		await expect(panel.locator('[data-setting="Temperature"]').getByRole('textbox')).toHaveValue('0.4');
		await panel.locator('[data-group="length"] summary').click();
		const limit = panel.locator('[data-setting="Max tokens"]');
		await expect(limit.getByRole('slider')).toHaveValue('8192');
		await expect(limit.getByRole('slider')).toHaveAttribute('aria-valuetext', '16384');
		await expect(limit.getByRole('textbox')).toHaveValue('16384');
		expect((await state(page)).conversations[0]?.settings).toEqual(settings);
		await panel.getByRole('button', { name: 'ביטול השינויים' }).click();
		const { temperature: _, dry_multiplier: __, ...others } = settings;
		await expect.poll(async () => (await state(page)).conversations[0]?.settings).toEqual(others);
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect.poll(async () => (await state(page)).conversations[0]?.settings).toEqual(settings);
	});

	test('the answer length slider sends its stepped limit or uses the default at the end', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		const limit = page.locator('[data-setting="Max tokens"]').getByRole('slider', { name: 'אורך תשובה מרבי' });
		await page.locator('[data-group="length"] summary').click();
		await expect(limit).toHaveAttribute('step', '256');
		await expect(limit).toHaveValue('8192');
		await limit.press('ArrowDown');
		await expect(limit).toHaveValue('7936');
		const streamedRequest = () => page.waitForRequest((request) =>
			request.url().endsWith('/v1/chat/completions') && request.method() === 'POST' && request.postDataJSON().stream === true);
		const limited = streamedRequest();
		await send(page, 'תשובה עם הגבלה');
		expect((await limited).postDataJSON().max_tokens).toBe(7936);
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await limit.press('End');
		await expect(limit).toHaveAttribute('aria-valuetext', 'ללא הגבלה');
		const unlimited = streamedRequest();
		await send(page, 'תשובה ללא הגבלה');
		expect((await unlimited).postDataJSON().max_tokens).toBeUndefined();
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
	});

	test('the thinking depth is a choice of each conversation', async ({ page }) => {
		await openChat(page);
		await page.getByRole('button', { name: 'חשיבה: גבוה' }).click();
		const depth = page.getByRole('dialog').getByRole('slider', { name: 'עומק חשיבה' });
		await expect(depth).toBeFocused();
		await depth.press('Home');
		await expect(depth).toHaveAttribute('aria-valuetext', 'כבוי, עונה מיד, בלי לחשוב');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'חשיבה: כבוי' })).toBeVisible();
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		const body = (await state(page)).requests[0]?.body;
		expect(body?.chat_template_kwargs).toMatchObject({ enable_thinking: false });
	});

	test('Settings > Chat saves the defaults, and the chat follows them', async ({ page }) => {
		await openApp(page, 'settings/chat', { level: 'developer', live: loaded() });
		await expect(page.getByRole('heading', { name: 'צ\'אט', level: 2 })).toBeVisible();
		await page.getByRole('textbox', { name: 'הנחיית מערכת כברירת מחדל' }).fill('תמיד בעברית.');
		await page.getByRole('textbox', { name: 'הנחיית מערכת כברירת מחדל' }).blur();
		await expect(page.locator('.srow').filter({ has: page.getByRole('textbox', { name: 'הנחיית מערכת כברירת מחדל' }) }).locator('.saved.on')).toHaveText('נשמר');
		await page.locator('.srow').filter({ hasText: 'שליחה במקש' }).getByRole('button', { name: 'Ctrl+Enter' }).click();
		const json = page.locator('.srow').filter({ hasText: 'פרמטרים נוספים לכל בקשה' }).getByRole('textbox');
		await json.fill('{ seed: 42 }');
		await json.blur();
		await expect(page.getByText('זה לא JSON תקין')).toBeVisible();
		await json.fill('{ "seed": 42 }');
		await json.blur();
		await expect(page.getByText('זה לא JSON תקין')).toHaveCount(0);
		await expect.poll(async () => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { chat?: Record<string, unknown> } }).values.chat).toMatchObject({ systemPrompt: 'תמיד בעברית.', sendKey: 'ctrl-enter', customJson: '{ "seed": 42 }' });

		await page.goto('/#/chat');
		await composer(page).fill('שורה ראשונה');
		await composer(page).press('Enter');
		expect((await state(page)).requests).toHaveLength(0);
		await composer(page).press('Control+Enter');
		await expect(answers(page)).toContainText('שלום!');
		const body = (await state(page)).requests[0]?.body;
		expect(body?.seed).toBe(42);
		expect(body?.messages[0]).toEqual({ role: 'system', content: expect.stringMatching(/^תמיד בעברית\.\n\nYou are /) });
	});

	test('what is typed in a field stays when another setting is saved', async ({ page }) => {
		// Saved in another window, or by an earlier press whose answer comes only now.
		const saved = async () => {
			const { revision, values } = (await (await page.request.get('/api/ui-preferences')).json()) as { revision: number; values: Record<string, unknown> };
			await pushLive(page, { ui: { revision: revision + 1, values: { ...values, chat: { ...(values.chat as object), sendKey: 'ctrl-enter' }, appearance: { readingWidth: 920 } } } });
		};
		await openApp(page, 'settings/chat', { level: 'developer', live: loaded() });
		const width = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--read-w'));
		const system = page.getByRole('textbox', { name: 'הנחיית מערכת כברירת מחדל' });
		await system.fill('תמיד בעברית');
		await saved();
		await expect(page.getByRole('button', { name: 'Ctrl+Enter' })).toHaveAttribute('aria-pressed', 'true');
		await expect(system).toHaveValue('תמיד בעברית');
		// So do the settings of one conversation.
		await openApp(page, 'chat', { level: 'developer', live: loaded() });
		const own = page.locator('.inspector textarea[id$="-system"]');
		await own.fill('רק עכשיו');
		await saved();
		await expect.poll(width).toBe('920px');
		await expect(own).toHaveValue('רק עכשיו');
	});

	for (const [level, shown] of [['basic', 0], ['advanced', 1]] as const) {
		test(`Settings > Chat at the ${level} level: the name and the region always, the reasoning budgets from the advanced level`, async ({ page }) => {
			await openApp(page, 'settings/chat', { level, live: loaded() });
			const row = (text: string) => page.locator('.srow').filter({ hasText: text });
			await expect(row('שם שיוצג למודל המקומי')).toBeVisible();
			await expect(row('הגדרות אזור למודל המקומי')).toBeVisible();
			await expect(row('יחידת תקציב חשיבה')).toHaveCount(shown);
			await expect(row('מסמן תקציב ללא הגבלה')).toHaveCount(4 * shown);
		});
	}

	test('with formatting while writing, every line but the current one shows as it will look', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		await expect(page.locator('.composer .live')).toHaveCount(0);
		await page.goto('/#/settings/chat');
		await page.getByRole('switch', { name: 'עיצוב Markdown תוך כדי כתיבה' }).click();
		await expect(page.locator('.srow').filter({ hasText: 'עיצוב Markdown תוך כדי כתיבה' }).locator('.saved.on')).toHaveText('נשמר');
		await page.goto('/#/chat');
		const box = composer(page);
		await box.click();
		await page.keyboard.type('# כותרת');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('- דבר **חשוב**');
		const lines = page.locator('.composer .live .line');
		await expect(lines).toHaveCount(2);
		await expect(lines.nth(0).locator('.look.heading')).toHaveText('כותרת');
		await expect(lines.nth(1)).toHaveClass(/writing/);
		await page.keyboard.press('ArrowUp');
		await expect(lines.nth(0)).toHaveClass(/writing/);
		await expect(lines.nth(1).locator('.strong')).toHaveText('חשוב');
		// Every line is in the same place as in the field under it, so the cursor is where the text is.
		const heights = await page.evaluate(() => {
			const field = document.querySelector<HTMLTextAreaElement>('[data-composer]');
			const live = document.querySelector<HTMLElement>('.composer .live .lines');
			return { field: field?.scrollHeight ?? 0, live: (live?.offsetHeight ?? 0) + 8 };
		});
		expect(Math.abs(heights.field - heights.live)).toBeLessThanOrEqual(2);
		// Selecting everything shows everything as it was written.
		await page.keyboard.press('Control+a');
		await expect(page.locator('.composer .live .writing')).toHaveCount(2);
		await expect(page.locator('.composer .live')).toHaveCSS('opacity', '0');
		await expect(box).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
		expect(await axe(page), 'formatted message box').toEqual([]);
		await page.keyboard.press('Enter');
		await expect(userMessages(page)).toContainText('כותרת');
		// The message shows at once, and the question goes to the engine only after the list of tools is here.
		await expect(answers(page)).toContainText('שלום!');
		const { requests } = await state(page);
		expect(JSON.stringify(requests.at(-1)?.body)).toContain('# כותרת\\n- דבר **חשוב**');
	});

	for (const theme of ['light', 'dark'] as const) {
		test(`multiline Markdown selection uses one text layer in ${theme} and in forced colors`, async ({ page }) => {
			await openChat(page, { level: 'advanced', theme });
			await page.request.post('/api/ui-preferences', { data: { values: { chat: { liveMarkdown: true } } } });
			const box = composer(page);
			const preview = page.locator('.composer .live');
			await expect(preview).toHaveCount(1);
			const text = '# שלום\n**Edge** in Hebrew and English';
			await box.fill(text);
			const selectedColors = () => box.evaluate((element) => {
				const selection = getComputedStyle(element, '::selection');
				return [selection.color, selection.backgroundColor];
			});
			await box.press('Control+a');
			await expect(preview).toHaveAttribute('data-selecting', 'true');
			await expect(preview).toHaveCSS('opacity', '0');
			const normal = theme === 'light' ? ['rgb(255, 255, 255)', 'rgb(7, 89, 133)'] : ['rgb(11, 18, 32)', 'rgb(165, 243, 252)'];
			expect(await selectedColors()).toEqual(normal);
			await box.blur();
			await expect(box).toHaveValue(text);
			await expect(preview).toHaveCSS('opacity', '0');
			await expect(box).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
			await page.emulateMedia({ forcedColors: 'active' });
			await expect(preview).toHaveCSS('display', 'none');
			await box.focus();
			await box.press('Control+a');
			const [foreground, background] = await selectedColors();
			expect(foreground).not.toBe(background);
			expect(background).not.toBe('rgba(0, 0, 0, 0)');
		});
	}

	test('tabs keep the open conversations above the chat', async ({ page }) => {
		await openApp(page, 'settings/appearance', { level: 'advanced', live: loaded() });
		const first = await seed(page, 'שיחה ראשונה');
		const second = await seed(page, 'שיחה שנייה');
		await page.getByRole('switch', { name: 'לשוניות לשיחות פתוחות' }).or(page.getByRole('checkbox', { name: 'לשוניות לשיחות פתוחות' })).check();
		await page.goto(`/#/chat/${first}`);
		await expect(answers(page)).toContainText('תשובה');
		await page.locator('.conv-row').filter({ hasText: 'שיחה שנייה' }).locator('.conv').click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${second}$`));
		const tabs = page.getByRole('navigation', { name: 'שיחות פתוחות' });
		await expect(tabs.locator('.ctab')).toHaveCount(2);
		await expect(tabs.locator('[aria-current="page"]')).toContainText('שיחה שנייה');
		await tabs.getByRole('button', { name: 'סגירת הלשונית "שיחה שנייה"' }).click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${first}$`));
		await expect(tabs.locator('.ctab')).toHaveCount(1);
	});
});

test.describe('detail levels of the chat', () => {
	test('basic hides the advanced parameters, the tools chip and the engine details', async ({ page }) => {
		await openChat(page, { level: 'basic' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await expect(page.locator('[data-setting="Top P"]')).toHaveCount(0);
		await expect(page.locator('.composer .chip').filter({ hasText: 'כלים' })).toHaveCount(0);
		await expect(answers(page).locator('.engine-card')).not.toContainText('עד המילה הראשונה');
	});

	test('advanced shows them', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await expect(page.locator('[data-setting="Top P"]').getByRole('slider')).toBeVisible();
		await expect(page.locator('.composer .chip').filter({ hasText: 'כלים' })).toBeVisible();
		await expect(answers(page).locator('.engine-card')).toContainText('עד המילה הראשונה');
		await expect(answers(page).locator('.engine-card')).toContainText('כבר היו במטמון');
	});
});

test.describe('accessibility of the chat (axe, WCAG 2.2 AA)', () => {
	for (const theme of ['light', 'dark'] as const) {
		test(`the chat screens have no violations, ${theme} theme`, async ({ page }) => {
			test.setTimeout(120_000);
			await openChat(page, { theme, level: 'developer' });
			expect(await axe(page), 'new chat').toEqual([]);
			await script(page, { reasoning: 'חושב קצת.', reply: 'תשובה עם `קוד` ו**הדגשה**.\n\n```js\nconst a = 1;\n```' });
			await send(page, 'שאלה');
			await expect(answers(page)).toContainText('const a = 1;');
			await answers(page).locator('.think').click();
			expect(await axe(page), 'conversation').toEqual([]);
			await page.locator('.chat-head .model-chip').click();
			expect(await axe(page), 'model picker').toEqual([]);
			await page.keyboard.press('Escape');
			await page.goto('/#/settings/chat');
			await expect(page.locator('[data-panel="chat"]')).toBeVisible();
			expect(await axe(page), 'settings chat').toEqual([]);
			await page.goto('/#/settings/appearance');
			await expect(page.locator('[data-panel="appearance"]')).toBeVisible();
			expect(await axe(page), 'settings appearance').toEqual([]);
		});
	}

	test('the error dialog and the English chat have no violations', async ({ page }) => {
		await openChat(page, { locale: 'en', level: 'advanced' });
		await expect(page.getByRole('heading', { name: 'What shall we work on today?' })).toBeVisible();
		await script(page, { error: 'out of memory' });
		await send(page, 'Hello');
		await expect(page.getByRole('dialog')).toBeVisible();
		expect(await axe(page), 'error dialog').toEqual([]);
	});
});
