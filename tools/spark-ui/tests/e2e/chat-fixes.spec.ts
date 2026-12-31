// Wave UI-8.3: fixes in the chat from the second round of checks (docs/UI_WAVE8_FIXES_PLAN_HE.md, section 5).
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, pushLive, type OpenOptions, wholeThinking } from './helpers';

const GB = 1024 ** 3;

function loaded() {
	return {
		models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false },
		metrics: { models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, prompt_tokens_per_second: 40, engine: true } }, memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB } }
	};
}

const composer = (page: Page) => page.getByRole('textbox', { name: /^(הודעה|Message)$/ });
const answers = (page: Page) => page.locator('.msg-ai');
const sendButton = (page: Page) => page.locator('.send-btn');

async function script(page: Page, value: Record<string, unknown>) {
	await page.request.post('/api/test/chat', { data: value });
}

async function openChat(page: Page, options: OpenOptions = {}) {
	await openApp(page, 'chat', { live: loaded(), ...options });
	await expect(composer(page)).toBeVisible();
}

async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}

// A conversation stored before the page opens, with one question and one answer.
async function seed(page: Page, name: string, answer: string, model = 'qwen3-30b-a3b', extra: Record<string, unknown> = {}) {
	const user = { id: `u${Math.random().toString(16).slice(2, 10)}`, parent: null, children: [] as string[], role: 'user', content: 'שאלה', created_at: Date.now() };
	const reply = { id: `a${Math.random().toString(16).slice(2, 10)}`, parent: user.id, children: [], role: 'assistant', content: answer, model, created_at: Date.now(), finish: 'stop', ...extra };
	user.children.push(reply.id);
	const response = await page.request.post('/api/conversations', { data: { name, model, settings: {}, messages: [user, reply], current: reply.id } });
	return ((await response.json()) as { id: string }).id;
}

const FLOW = '```mermaid\ngraph TD\n  A[התחלה] --> B{האם זה עובד?}\n  B -->|כן| C[Done]\n  B -->|לא| D[לתקן]\n```';
const SEQUENCE = '```mermaid\nsequenceDiagram\n  participant U as משתמש\n  participant S as Server\n  U->>S: בקשה\n  S-->>U: תשובה\n```';
const CLASSES = '```mermaid\nclassDiagram\n  class Animal {\n    +String name\n    +move()\n  }\n  class Dog\n  Animal <|-- Dog : יורש\n```';
const GANTT = '```mermaid\ngantt\n  title תוכנית\n  dateFormat YYYY-MM-DD\n  section שלב\n  כתיבה :a1, 2026-01-01, 3d\n  בדיקה :after a1, 2d\n```';

// The words of every text element of a diagram, and whether each one takes room on the screen.
async function diagramWords(page: Page, index: number) {
	return page.locator('.msg-ai .mermaid-block').nth(index).evaluate((block) => {
		const texts = [...block.querySelectorAll('svg text')];
		return { words: texts.map((text) => text.textContent ?? '').join(' | '), empty: texts.filter((text) => (text.textContent ?? '').trim() && text.getBoundingClientRect().width < 1).length, foreign: block.querySelectorAll('foreignObject').length };
	});
}

test.describe('Mermaid diagrams (8.3.2)', () => {
	for (const theme of ['light', 'dark'] as const) {
		test(`flowchart, sequence, class and Gantt diagrams draw with Hebrew and English labels (${theme})`, async ({ page }) => {
			await openChat(page, { theme });
			const id = await seed(page, 'תרשימים', [FLOW, SEQUENCE, CLASSES, GANTT].join('\n\nעוד:\n\n'));
			await page.goto(`/#/chat/${id}`);
			const blocks = page.locator('.msg-ai .mermaid-block');
			await expect(blocks).toHaveCount(4);
			for (let index = 0; index < 4; index++) await expect(blocks.nth(index).locator('.diagram-art svg')).toBeVisible();
			await expect(page.locator('.diagram-failed')).toHaveCount(0);
			await expect(page.locator('.diagram-wait')).toHaveCount(0);
			const expected = [['התחלה', 'האם זה עובד?', 'Done', 'לתקן', 'כן'], ['משתמש', 'Server', 'בקשה', 'תשובה'], ['Animal', 'Dog', 'יורש'], ['תוכנית', 'שלב', 'כתיבה', 'בדיקה']];
			for (const [index, words] of expected.entries()) {
				const found = await diagramWords(page, index);
				for (const word of words) expect(found.words, `diagram ${index}`).toContain(word);
				expect(found.empty, `diagram ${index}`).toBe(0);
				expect(found.foreign, `diagram ${index}`).toBe(0);
			}
			await page.locator('.msg-ai .mermaid-block').first().scrollIntoViewIfNeeded();
			expect(await axe(page)).toEqual([]);
		});
	}

	test('a diagram draws as soon as its block closes, while the answer goes on, with a note until then', async ({ page }) => {
		await openChat(page);
		const wait = Array.from({ length: 30 }, (_, index) => `  %% line ${index}`).join('\n');
		const tail = Array.from({ length: 60 }, (_, index) => `משפט ${index} בהמשך התשובה.`).join(' ');
		await script(page, { chunk: 6, delayMs: 25, reply: `הנה:\n\n\`\`\`mermaid\ngraph TD\n${wait}\n  A[ראשון] --> B[שני]\n\`\`\`\n\n${tail}` });
		await send(page, 'תרשים');
		const block = answers(page).locator('.mermaid-block');
		await expect(block.locator('.diagram-wait')).toHaveText('תרשים בהכנה...');
		await expect(block.locator('pre')).toContainText('graph TD');
		await expect(block.locator('.diagram-art svg')).toBeVisible();
		// The answer is still being written when the diagram shows.
		await expect(sendButton(page)).toHaveAttribute('aria-label', 'עצירה');
		expect((await diagramWords(page, 0)).words).toContain('ראשון');
		await expect(answers(page)).toContainText('משפט 59', { timeout: 20_000 });
		await expect(block.locator('.diagram-art svg')).toBeVisible();
	});

	test('a new theme draws the diagram again in its colors', async ({ page }) => {
		await openChat(page);
		const id = await seed(page, 'תרשים', FLOW);
		await page.goto(`/#/chat/${id}`);
		const block = page.locator('.msg-ai .mermaid-block');
		await expect(block.locator('.diagram-art svg')).toBeVisible({ timeout: 12_000 });
		await expect(block).toHaveAttribute('data-drawn', 'default');
		await page.request.post('/api/ui-preferences', { data: { values: { theme: 'dark' } } });
		await expect(block).toHaveAttribute('data-drawn', 'dark');
		await expect(block.locator('.diagram-art svg')).toBeVisible();
	});
});

test.describe('HTML preview in the chat (8.3.3)', () => {
	const PAGE = '```html\n<div id="out">...</div>\n<script>document.getElementById("out").textContent = "הקוד רץ " + (2 + 3);</script>\n```';

	test('a closed HTML block shows its page in place of the code, with Code / Preview and Open large', async ({ page }) => {
		await openChat(page);
		const id = await seed(page, 'דף', `הנה דף:\n\n${PAGE}\n\nזהו.`);
		await page.goto(`/#/chat/${id}`);
		const block = page.locator('.msg-ai .codeblock[data-page]');
		const frame = block.locator('iframe');
		await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
		await expect(frame).toHaveAttribute('csp', /connect-src 'none'/);
		await expect(frame).toHaveAttribute('src', '/preview.html');
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('#out')).toHaveText('הקוד רץ 5');
		await expect(block.locator('pre')).toBeHidden();
		// The frame takes the height of its page.
		await expect.poll(async () => frame.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(120);
		await expect(block.getByRole('button', { name: 'תצוגה מקדימה' })).toHaveAttribute('aria-pressed', 'true');
		await block.getByRole('button', { name: 'קוד' }).click();
		await expect(block.locator('pre')).toBeVisible();
		await expect(block.locator('iframe')).toHaveCount(0);
		await expect(block.getByRole('button', { name: 'קוד' })).toHaveAttribute('aria-pressed', 'true');
		await block.getByRole('button', { name: 'תצוגה מקדימה' }).click();
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('#out')).toHaveText('הקוד רץ 5');
		await block.getByRole('button', { name: 'מסך מלא' }).click();
		const sheet = page.getByRole('dialog', { name: 'דף HTML' });
		await expect(sheet).toContainText('אין לו גישה לתוכנה');
		await expect(sheet.frameLocator('iframe').locator('#out')).toHaveText('הקוד רץ 5');
		expect(await axe(page)).toEqual([]);
	});

	test('the page cannot reach the app, its data, the manager or the internet', async ({ page }) => {
		await openChat(page);
		const probe = [
			'<ul id="r"></ul><img src="https://example.com/pixel.png" alt="">',
			'<script>',
			'const r = document.getElementById("r");',
			'const add = (name, value) => { const li = document.createElement("li"); li.id = name; li.textContent = value; r.append(li); };',
			'try { add("parent", String(parent.document.title)); } catch (e) { add("parent", "blocked"); }',
			'try { add("storage", String(localStorage.length)); } catch (e) { add("storage", "blocked"); }',
			'try { add("cookie", document.cookie || "empty"); } catch (e) { add("cookie", "blocked"); }',
			'fetch("/api/application").then(() => add("fetch", "open"), () => add("fetch", "blocked"));',
			'fetch("https://example.com/").then(() => add("internet", "open"), () => add("internet", "blocked"));',
			'add("origin", String(self.origin));',
			'</script>'
		].join('\n');
		const id = await seed(page, 'בדיקה', '```html\n' + probe + '\n```');
		await page.goto(`/#/chat/${id}`);
		await page.locator('.msg-ai .codeblock[data-page]').getByRole('button', { name: 'תצוגה מקדימה' }).click();
		const inner = page.frameLocator('.msg-ai .page-view iframe');
		await expect(inner.locator('#parent')).toHaveText('blocked');
		await expect(inner.locator('#storage')).toHaveText('blocked');
		await expect(inner.locator('#cookie')).toHaveText('blocked');
		await expect(inner.locator('#fetch')).toHaveText('blocked');
		await expect(inner.locator('#internet')).toHaveText('blocked');
		await expect(inner.locator('#origin')).toHaveText('null');
		// The picture from the internet was stopped, and the reader may allow it for this preview only.
		const block = page.locator('.msg-ai .codeblock[data-page]');
		await expect(block.locator('.page-net')).toContainText('הדף ניסה לטעון קבצים מהאינטרנט');
		await block.getByRole('button', { name: 'לאפשר טעינה מהאינטרנט לתצוגה הזו' }).click();
		await expect(block.locator('iframe')).toHaveAttribute('src', '/preview.html?net=1');
		await expect(block.locator('iframe')).toHaveAttribute('csp', /connect-src https:/);
		await expect(block.locator('.page-net')).toHaveCount(0);
		// Even then the page has no origin and cannot reach the manager.
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('#fetch')).toHaveText('blocked');
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('#parent')).toHaveText('blocked');
	});

	test('while the answer writes the block, it shows code; closing the block shows the page', async ({ page }) => {
		await openChat(page);
		const body = Array.from({ length: 40 }, (_, index) => `<p>שורה ${index}</p>`).join('\n');
		const tail = Array.from({ length: 50 }, (_, index) => `המשך ${index}.`).join(' ');
		await script(page, { chunk: 8, delayMs: 25, reply: `דף:\n\n\`\`\`html\n${body}\n\`\`\`\n\n${tail}` });
		await send(page, 'דף');
		const block = answers(page).locator('.codeblock[data-page]');
		await expect(block.locator('pre')).toContainText('שורה 3');
		await expect(block.locator('iframe')).toHaveCount(0);
		await expect(block.getByRole('button', { name: 'קוד' })).toBeHidden();
		await expect(block.locator('iframe')).toHaveCount(1);
		await expect(sendButton(page)).toHaveAttribute('aria-label', 'עצירה');
		await expect(block.getByRole('button', { name: 'תצוגה מקדימה' })).toHaveAttribute('aria-pressed', 'true');
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('p').last()).toHaveText('שורה 39');
		await expect(answers(page)).toContainText('המשך 49.', { timeout: 20_000 });
		await expect(page.frameLocator('.msg-ai .page-view iframe').locator('p').first()).toHaveText('שורה 0');
	});
});

// A long answer that writes slowly, so the list grows below the reader.
const LONG = Array.from({ length: 80 }, (_, index) => `שורה ${index + 1} של תשובה ארוכה שנכתבת לאט.`).join('\n\n');
const list = (page: Page) => page.locator('.msgs');
const fromEnd = (page: Page) => list(page).evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight);

async function writeLong(page: Page) {
	await openChat(page);
	await script(page, { reply: LONG, chunk: 12, delayMs: 40 });
	await send(page, 'כתוב תשובה ארוכה');
	await expect(page.locator('.msg-ai.streaming')).toBeVisible();
	// The answer is longer than the list, and the list follows its end.
	await expect.poll(() => list(page).evaluate((box) => box.scrollHeight - box.clientHeight), { timeout: 30_000 }).toBeGreaterThan(400);
	await expect.poll(() => fromEnd(page)).toBeLessThan(4);
}

// The list stays where the reader left it while the answer goes on.
async function staysUp(page: Page) {
	await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeVisible();
	const top = await list(page).evaluate((box) => box.scrollTop);
	await page.waitForTimeout(600);
	expect(await list(page).evaluate((box) => box.scrollTop)).toBeLessThanOrEqual(top + 1);
	expect(await fromEnd(page)).toBeGreaterThan(20);
}

test.describe('Following the answer (8.3.1)', () => {
	test('the answer has no blinking caret while it writes', async ({ page }) => {
		await writeLong(page);
		await expect(page.locator('.msg-ai .caret')).toHaveCount(0);
	});

	test('a small wheel up stops the follow, and the end button brings it back', async ({ page }) => {
		await writeLong(page);
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -40);
		await staysUp(page);
		await page.getByRole('button', { name: 'להודעה האחרונה' }).click();
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
		await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeHidden();
		// The follow is back: the list goes on with the answer.
		const height = await list(page).evaluate((element) => element.scrollHeight);
		await expect.poll(() => list(page).evaluate((element) => element.scrollHeight)).toBeGreaterThan(height);
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
	});

	test('a key that scrolls up stops the follow', async ({ page }) => {
		await writeLong(page);
		// The focus is on a button of the question, so the keys scroll the list. The focus itself does not move the list.
		await page.locator('.msg-user button').first().evaluate((button: HTMLElement) => button.focus({ preventScroll: true }));
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
		await page.keyboard.press('ArrowUp');
		await staysUp(page);
	});

	test('a scroll bar that is held and moved up by a few pixels stops the follow', async ({ page }) => {
		await writeLong(page);
		// A press on the list itself, out of every message, is a press on its scroll bar.
		await list(page).evaluate((box) => {
			box.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
			box.scrollTop -= 6;
		});
		await page.waitForTimeout(100);
		await page.evaluate(() => dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' })));
		await staysUp(page);
	});

	test('the follow comes back when the reader scrolls down to the end', async ({ page }) => {
		await writeLong(page);
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -200);
		await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeVisible();
		// The button comes with the press of the wheel, and the list moves a moment later.
		await expect.poll(() => fromEnd(page)).toBeGreaterThan(100);
		await list(page).evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
		await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeHidden();
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
		const height = await list(page).evaluate((element) => element.scrollHeight);
		await expect.poll(() => list(page).evaluate((element) => element.scrollHeight)).toBeGreaterThan(height);
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
	});

	test('the follow comes back also when more text comes before the browser reports the scroll', async ({ page }) => {
		await writeLong(page);
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -200);
		await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeVisible();
		// The button comes with the press of the wheel, and the list moves a moment later.
		await expect.poll(() => fromEnd(page)).toBeGreaterThan(100);
		await list(page).evaluate((element) => {
			element.scrollTo({ top: element.scrollHeight });
			const more = document.createElement('p');
			more.style.height = '80px';
			element.querySelector('.msg-ai.streaming')!.append(more);
		});
		await expect(page.getByRole('button', { name: 'להודעה האחרונה' })).toBeHidden();
		await expect.poll(() => fromEnd(page)).toBeLessThan(4);
	});
});

// A key as a Hebrew keyboard sends it: the place of the key, the Hebrew letter, and the letter it writes.
async function typeHebrew(page: Page, key: string, code: string) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key, unmodifiedText: key, windowsVirtualKeyCode: code.charCodeAt(3) });
	await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: code.charCodeAt(3) });
	await cdp.detach();
}

const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

// An answer that writes for about two seconds, so a test can act while it writes.
async function slowAnswer(page: Page, text = 'שאלה') {
	await script(page, { reply: 'תשובה שנכתבת לאט, מילה אחרי מילה, עד הסוף.', chunk: 2, delayMs: 90 });
	await send(page, text);
	await expect(page.locator('.msg-ai.streaming')).toBeVisible();
}

async function answerEnds(page: Page) {
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 15_000 });
	await page.waitForTimeout(200);
}

test.describe('The focus of the message box (8.3.7)', () => {
	test('the box takes the focus when the chat opens, in a new conversation and in another one', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		const first = await seed(page, 'שיחה ראשונה', 'תשובה ראשונה');
		await seed(page, 'שיחה שנייה', 'תשובה שנייה');
		await page.locator('.rail [data-area="chat"]').click();
		await expect(composer(page)).toBeFocused();
		await page.locator(`[data-conv="${first}"]`).click();
		await expect(page.locator('.msg-ai')).toContainText('תשובה ראשונה');
		await expect(composer(page)).toBeFocused();
		await page.getByRole('button', { name: /שיחה חדשה/ }).first().click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(composer(page)).toBeFocused();
		// Alt+1 opens the chat with the focus in the box; the other screens keep it on the rail.
		await page.keyboard.press('Alt+2');
		await expect(page.locator('.rail [data-area="models"]')).toBeFocused();
		await page.keyboard.press('Alt+1');
		await expect(composer(page)).toBeFocused();
	});

	test('a send by the button and a stop give the focus back to the box', async ({ page }) => {
		await openChat(page);
		await composer(page).fill('שאלה ראשונה');
		await sendButton(page).click();
		await expect(composer(page)).toBeFocused();
		await expect(answers(page)).toContainText('שלום!');
		// Enter stops an answer that is still written instead of sending, so the first answer must end first.
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await script(page, { reply: 'תשובה ארוכה שנכתבת לאט מאוד, מילה אחרי מילה.', chunk: 2, delayMs: 150 });
		await send(page, 'שאלה שנייה');
		await expect(composer(page)).toBeFocused();
		await expect(sendButton(page)).toHaveAccessibleName('עצירה');
		await sendButton(page).click();
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await expect(composer(page)).toBeFocused();
	});

	test('the end of an answer gives the focus back to the box', async ({ page }) => {
		await openChat(page);
		await slowAnswer(page);
		await blur(page);
		await expect(composer(page)).not.toBeFocused();
		await answerEnds(page);
		await expect(composer(page)).toBeFocused();
	});

	test('a menu or a panel of the chat gives the focus to the box when it closes', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		// Attach: closed with Esc.
		await page.getByRole('button', { name: 'צירוף לשיחה' }).click();
		await expect(page.getByRole('menu')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toBeHidden();
		await expect(composer(page)).toBeFocused();
		// The thinking depth: a choice.
		await page.locator('.composer').getByRole('button', { name: /^חשיבה:/ }).click();
		await expect(page.getByRole('dialog').getByRole('slider', { name: 'עומק חשיבה' })).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('Escape');
		await expect(composer(page)).toBeFocused();
		// The tools: closed with Esc.
		await page.locator('.composer').getByRole('button', { name: /^כלים:/ }).click();
		await expect(page.getByRole('dialog', { name: 'הכלים שהמודל מקבל' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(composer(page)).toBeFocused();
		// The actions of the conversation: closed with Esc.
		await page.locator('.chat-head').getByRole('button', { name: 'פעולות על השיחה' }).click();
		await page.keyboard.press('Escape');
		await expect(composer(page)).toBeFocused();
		// A model was chosen.
		await page.locator('.chat-head .model-chip').click();
		await page.getByRole('dialog', { name: 'בחירת מודל לשיחה' }).locator('[data-model="gemma-3-12b"]').click();
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma 3 12B');
		await expect(composer(page)).toBeFocused();
		// The settings of the conversation: closed with their button.
		const toggle = page.locator('.chat-head [data-toggle="inspector"]');
		if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
		await toggle.click();
		await expect(composer(page)).toBeFocused();
	});

	test('a new name from the menu keeps the focus in its field', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await page.locator('.chat-head').getByRole('button', { name: 'פעולות על השיחה' }).click();
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		const name = page.getByRole('textbox', { name: 'שם חדש לשיחה' });
		await expect(name).toBeFocused();
		await page.waitForTimeout(500);
		await expect(name).toBeFocused();
	});

	test('a press on an empty part of the conversation puts the focus in the box, and a press on text does not', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await answerEnds(page);
		await blur(page);
		await answers(page).locator('p').first().click();
		await expect(composer(page)).not.toBeFocused();
		// The empty side of the column of messages, beside the bubble of the question.
		const column = (await page.locator('.msgs-inner').boundingBox())!;
		const bubble = (await page.locator('.msg-user .bubble').first().boundingBox())!;
		const side = bubble.x > column.x + column.width / 2 ? column.x + 20 : column.x + column.width - 20;
		expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.matches('[data-message], .msgs-inner, .msgs'), [side, bubble.y + bubble.height / 2] as const)).toBe(true);
		await page.mouse.click(side, bubble.y + bubble.height / 2);
		await expect(composer(page)).toBeFocused();
	});

	test('the focus does not move while text is selected', async ({ page }) => {
		await openChat(page);
		await slowAnswer(page, 'שאלה שאפשר לסמן אותה');
		await page.locator('.msg-user .bubble').first().click({ clickCount: 3 });
		const selected = () => page.evaluate(() => getSelection()?.toString() ?? '');
		await expect.poll(selected).toContain('שאלה שאפשר לסמן אותה');
		await answerEnds(page);
		await expect(composer(page)).not.toBeFocused();
		expect(await selected()).toContain('שאלה שאפשר לסמן אותה');
	});

	test('selected text holds the focus only until it is copied or let go', async ({ page }) => {
		await openChat(page);
		await slowAnswer(page, 'שאלה לסימון');
		const words = page.locator('.msg-user .bubble');
		await words.dblclick();
		await answerEnds(page);
		await expect(composer(page)).not.toBeFocused();
		// A copy ends it.
		await page.keyboard.press('Control+c');
		await expect(composer(page)).toBeFocused();
		// So does a press that takes the selection away.
		await slowAnswer(page, 'עוד שאלה');
		await words.last().dblclick();
		await answerEnds(page);
		await expect(composer(page)).not.toBeFocused();
		await answers(page).last().locator('p').first().click();
		await expect(composer(page)).toBeFocused();
	});

	test('a slider of the panel and a button in the answer do not hold the focus', async ({ page }) => {
		await openChat(page, { level: 'advanced' });
		const toggle = page.locator('.chat-head [data-toggle="inspector"]');
		if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
		await slowAnswer(page);
		await page.locator('.inspector .slide').first().click();
		await expect(composer(page)).not.toBeFocused();
		await answerEnds(page);
		await expect(composer(page)).toBeFocused();
		// A press of the mouse on a button of the conversation gives the focus back at once; the keyboard stays on it.
		await answers(page).last().hover();
		const copy = answers(page).last().getByRole('button', { name: 'העתקה' });
		await copy.click();
		await expect(composer(page)).toBeFocused();
		await copy.focus();
		await page.keyboard.press('Enter');
		await page.waitForTimeout(200);
		await expect(copy).toBeFocused();
	});

	test('a page inside an answer keeps the focus until a press out of it', async ({ page }) => {
		await openChat(page);
		await script(page, { reply: 'הנה:\n\n```html\n<!doctype html><html><body><p>page</p></body></html>\n```\n\nסוף התשובה עם עוד כמה מילים.', chunk: 3, delayMs: 60, holdAt: 30 });
		await send(page, 'דף');
		const frame = page.locator('.msg-ai iframe').first();
		await expect(frame).toBeVisible();
		// The answer ends only after the press, also on a slow computer.
		await frame.click({ position: { x: 40, y: 30 } });
		await expect(frame).toBeFocused();
		await script(page, { holdAt: null });
		await answerEnds(page);
		await expect(frame).toBeFocused();
		await answers(page).locator('p').first().click();
		await expect(composer(page)).toBeFocused();
	});

	test('a paste out of every field goes to the box', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await answerEnds(page);
		await blur(page);
		await page.keyboard.press('Control+v');
		await expect(composer(page)).toBeFocused();
	});

	test('the focus does not move from another field', async ({ page }) => {
		await openChat(page);
		await slowAnswer(page);
		const search = page.locator('.inspector').getByRole('textbox', { name: 'הנחיה לשיחה הזו' });
		await search.click();
		await search.pressSequentially('abc');
		await answerEnds(page);
		await expect(search).toBeFocused();
		await expect(search).toHaveValue('abc');
	});

	test('the focus does not move while a dialog is open', async ({ page }) => {
		await openChat(page);
		await slowAnswer(page);
		await page.keyboard.press('Control+k');
		const palette = page.getByRole('dialog');
		await expect(palette).toBeVisible();
		await answerEnds(page);
		await expect(palette).toBeVisible();
		await expect(composer(page)).not.toBeFocused();
		await expect(palette.locator('input').first()).toBeFocused();
	});

	test('a letter typed out of every field goes to the box, also from a Hebrew keyboard, and shortcuts stay shortcuts', async ({ page }) => {
		await openChat(page);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		await composer(page).fill('טיוטה ');
		await blur(page);
		await typeHebrew(page, 'ש', 'KeyA');
		await expect(composer(page)).toBeFocused();
		await expect(composer(page)).toHaveValue('טיוטה ש');
		// From a button of the conversation too.
		await page.locator('.chat-head [data-toggle="list"]').focus();
		await typeHebrew(page, 'ל', 'KeyK');
		await expect(composer(page)).toHaveValue('טיוטה של');
		// A shortcut opens its window and writes nothing.
		await blur(page);
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(composer(page)).toHaveValue('טיוטה של');
		// A letter in another field stays there.
		await page.getByRole('button', { name: 'חיפוש בשיחות' }).click();
		const search = page.getByRole('combobox', { name: 'חיפוש ופקודות' });
		await expect(search).toBeFocused();
		await typeHebrew(page, 'ב', 'KeyC');
		await expect(search).toHaveValue('ב');
		await expect(composer(page)).toHaveValue('טיוטה של');
	});

	test('one press anywhere in the box, its edges too, puts the focus in it', async ({ page }) => {
		await openChat(page);
		const box = (await page.locator('.composer').boundingBox())!;
		const field = (await composer(page).boundingBox())!;
		// Nothing covers the field: the press at its middle reaches it.
		expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.matches('textarea[data-composer]'), [field.x + field.width / 2, field.y + field.height / 2] as const)).toBe(true);
		for (const [x, y] of [[box.x + 5, box.y + 5], [box.x + box.width - 5, box.y + box.height - 4], [box.x + box.width / 2, box.y + box.height - 20]] as const) {
			await blur(page);
			await page.mouse.click(x, y);
			await expect(composer(page)).toBeFocused();
		}
	});
});

test('the list of models opens under the middle of the name and the unload button together', async ({ page }) => {
	for (const locale of ['he', 'en'] as const) {
		await openChat(page, { locale });
		await page.locator('.chat-head .model-chip').click();
		const middle = async (part: string) => {
			const place = (await page.locator(part).boundingBox())!;
			return place.x + place.width / 2;
		};
		await expect(page.getByRole('dialog').locator('[data-model]').first()).toBeVisible();
		await expect.poll(async () => Math.abs((await middle('.chat-head .model-actions')) - (await middle('[data-popover-content]')))).toBeLessThan(1.5);
	}
});

// The middle of a part, and whether a press there reaches it (nothing lies over it).
async function reachable(page: Page, selector: string) {
	return page.locator(selector).first().evaluate((element) => {
		const box = element.getBoundingClientRect();
		const x = box.left + box.width / 2;
		const y = box.top + box.height / 2;
		const inside = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight;
		const hit = document.elementFromPoint(x, y);
		return inside && hit !== null && (hit === element || element.contains(hit));
	});
}

test.describe('The list and the settings over the conversation (8.3.4)', () => {
	for (const scale of [1, 2]) {
		test(`at 640 x 360 points${scale === 2 ? ' (200% zoom)' : ''}: a close button, a press beside the panel and Esc close it, and its button stays in reach`, async ({ browser }) => {
			const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: scale, locale: 'he-IL', reducedMotion: 'reduce' });
			const page = await context.newPage();
			await openChat(page);
			const id = await seed(page, 'שיחה', 'תשובה');
			await page.goto(`/#/chat/${id}`);
			await expect(answers(page)).toContainText('תשובה');
			const chat = page.locator('[data-chat]');
			const listToggle = '.chat-head [data-toggle="list"]';
			const settingsToggle = '.chat-head [data-toggle="inspector"]';

			// The list: its button closes it again, and nothing covers that button.
			await page.locator(listToggle).click();
			await expect(chat).not.toHaveClass(/list-closed/);
			expect(await reachable(page, listToggle)).toBe(true);
			expect(await reachable(page, '.conv-list .list-close')).toBe(true);
			expect(await axe(page)).toEqual([]);
			await page.locator(listToggle).click();
			await expect(chat).toHaveClass(/list-closed/);
			// The close button of the list.
			await page.locator(listToggle).click();
			await page.locator('.conv-list').getByRole('button', { name: 'סגירת רשימת השיחות' }).click();
			await expect(chat).toHaveClass(/list-closed/);
			await expect(page.locator(listToggle)).toBeFocused();
			// A press beside the list.
			await page.locator(listToggle).click();
			const dim = (await page.locator('.cover-dim').boundingBox())!;
			const list = (await page.locator('.conv-list').boundingBox())!;
			const beside = list.x > dim.x + dim.width / 2 ? dim.x + 20 : dim.x + dim.width - 20;
			await page.mouse.click(beside, dim.y + dim.height / 2);
			await expect(chat).toHaveClass(/list-closed/);
			await expect(composer(page)).toBeFocused();
			// Esc.
			await page.locator(listToggle).click();
			await page.locator('.conv-list').getByRole('button').first().focus();
			await page.keyboard.press('Escape');
			await expect(chat).toHaveClass(/list-closed/);

			// The settings of the conversation, the same way.
			await page.locator(settingsToggle).click();
			await expect(chat).not.toHaveClass(/insp-closed/);
			expect(await reachable(page, settingsToggle)).toBe(true);
			await expect(page.locator('.inspector')).toBeFocused();
			expect(await axe(page)).toEqual([]);
			// The title stays in sight when the settings scroll, and the button that opened the panel closes it.
			await page.locator('.inspector').evaluate((panel) => panel.scrollTo({ top: panel.scrollHeight }));
			expect(await reachable(page, '.inspector .insp-head h2')).toBe(true);
			await expect(page.locator('.insp-head button')).toHaveCount(0);
			await page.locator(settingsToggle).click();
			await expect(chat).toHaveClass(/insp-closed/);
			await expect(composer(page)).toBeFocused();
			await page.locator(settingsToggle).click();
			const dim2 = (await page.locator('.cover-dim').boundingBox())!;
			const panel = (await page.locator('.inspector').boundingBox())!;
			const beside2 = panel.x > dim2.x + dim2.width / 2 ? dim2.x + 20 : dim2.x + dim2.width - 20;
			// On the conversation: the message box stays in use beside the settings.
			await page.mouse.click(beside2, dim2.y + 20);
			await expect(chat).toHaveClass(/insp-closed/);
			await page.locator(settingsToggle).click();
			await page.locator(settingsToggle).click();
			await expect(chat).toHaveClass(/insp-closed/);
			await page.locator(settingsToggle).click();
			await page.locator('.inspector').getByRole('textbox').first().focus();
			await page.keyboard.press('Escape');
			await expect(chat).toHaveClass(/insp-closed/);
			await expect(composer(page)).toBeFocused();
			await context.close();
		});
	}
});

// A code block of many lines, written slowly.
const CODE = '```python\n' + Array.from({ length: 70 }, (_, index) => `print("line ${index + 1}")`).join('\n') + '\n```\n\nסוף.';

test.describe('Code blocks and the thinking (8.3.5)', () => {
	test('wheel down over a clipped code block scrolls the conversation before the code ends', async ({ page }) => {
		await page.setViewportSize({ width: 920, height: 540 });
		await openChat(page);
		const id = await seed(page, 'קוד', `${CODE}\n\n${LONG}`);
		await page.goto(`/#/chat/${id}`);
		const pre = answers(page).locator('.codeblock[data-folded="true"][data-long="true"] pre');
		const start = await pre.evaluate((code) => {
			const box = code.closest<HTMLElement>('.msgs')!;
			const bottom = box.getBoundingClientRect().bottom;
			box.scrollTop += code.getBoundingClientRect().top - bottom + 140;
			code.scrollTop = 120;
			const rect = code.getBoundingClientRect();
			return { x: rect.left + rect.width / 2, y: rect.top + 60, clipped: rect.bottom > bottom, codeTop: code.scrollTop, chatTop: box.scrollTop };
		});
		expect(start.clipped).toBe(true);
		expect(await fromEnd(page)).toBeGreaterThan(120);
		expect(await pre.evaluate((code) => code.scrollHeight - code.clientHeight - code.scrollTop)).toBeGreaterThan(120);
		await page.mouse.move(start.x, start.y);
		await page.mouse.wheel(0, 120);
		await expect.poll(() => list(page).evaluate((box) => box.scrollTop)).toBeGreaterThan(start.chatTop);
		expect(await pre.evaluate((code) => code.scrollTop)).toBe(start.codeTop);
	});

	test('wheel scrolls visible code on both axes and continues down the conversation at the end', async ({ page }) => {
		await openChat(page);
		const wideCode = CODE.replace('print("line 1")', 'x'.repeat(400));
		const id = await seed(page, 'קוד', `${wideCode}\n\n${LONG}`);
		await page.goto(`/#/chat/${id}`);
		const pre = answers(page).locator('.codeblock[data-folded="true"][data-long="true"] pre');
		const start = await pre.evaluate((code) => {
			const box = code.closest<HTMLElement>('.msgs')!;
			const viewport = box.getBoundingClientRect();
			box.scrollTop += code.getBoundingClientRect().top - viewport.top - 48;
			const rect = code.getBoundingClientRect();
			return { x: rect.left + rect.width / 2, y: rect.top + 60, visible: rect.top >= viewport.top && rect.bottom <= viewport.bottom, chatTop: box.scrollTop };
		});
		expect(start.visible).toBe(true);
		expect(await fromEnd(page)).toBeGreaterThan(120);
		await page.mouse.move(start.x, start.y);
		await page.mouse.wheel(120, 0);
		await expect.poll(() => pre.evaluate((code) => code.scrollLeft)).toBeGreaterThan(0);
		await page.mouse.wheel(0, 120);
		await expect.poll(() => pre.evaluate((code) => code.scrollTop)).toBeGreaterThan(0);
		expect(await list(page).evaluate((box) => box.scrollTop)).toBe(start.chatTop);
		await pre.evaluate((code) => { code.scrollTop = code.scrollHeight; });
		await page.mouse.wheel(0, 120);
		await expect.poll(() => list(page).evaluate((box) => box.scrollTop)).toBeGreaterThan(start.chatTop);
	});

	test('a long code block starts collapsed at its first line and the two arrows show what the button does', async ({ page }) => {
		await openChat(page);
		const id = await seed(page, 'קוד', CODE);
		await page.goto(`/#/chat/${id}`);
		const block = page.locator('.msg-ai .codeblock');
		const pre = block.locator('pre');
		const toggle = block.locator('[data-fold]');
		const arrows = () => toggle.locator('svg path').evaluateAll((paths) => paths.map((path) => {
			const arrow = path as SVGPathElement;
			return Math.sign(arrow.getPointAtLength(arrow.getTotalLength() / 2).y - arrow.getPointAtLength(0).y);
		}));
		await expect(block).toHaveAttribute('data-folded', 'true');
		expect(await pre.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(480);
		expect(await pre.evaluate((element) => element.scrollTop)).toBe(0);
		await expect(toggle).toHaveAccessibleName('גובה מלא');
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(await arrows()).toEqual([-1, 1]);
		expect(await axe(page)).toEqual([]);
		await toggle.click();
		await expect(block).toHaveAttribute('data-folded', 'false');
		expect(await pre.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
		await expect(toggle).toHaveAccessibleName('כיווץ');
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		expect(await arrows()).toEqual([1, -1]);
		await toggle.click();
		await expect(block).toHaveAttribute('data-folded', 'true');
		// A short block has nothing to collapse.
		const short = await seed(page, 'קצר', '```js\nlet a = 1;\n```');
		await page.goto(`/#/chat/${short}`);
		await expect(pre).toHaveText('let a = 1;');
		await expect(toggle).toBeHidden();
	});

	test('a block follows its end while streaming and keeps the place chosen by wheel or keyboard', async ({ page }) => {
		await openChat(page);
		// The first lines come fast, the ones that the test looks at slowly, so they last also on a slow computer, and the rest at once.
		const quotedCode = '> ```python\n' + Array.from({ length: 200 }, (_, index) => `> print("line ${index + 1}")`).join('\n') + '\n> ```';
		await script(page, { reply: quotedCode, chunk: 8, delayMs: 20 });
		await send(page, 'כתוב קוד ארוך');
		const block = page.locator('.msg-ai .codeblock').first();
		await expect(block).toHaveAttribute('data-folded', 'true');
		// The block is drawn again with every word: each look reads the block on the screen at that moment.
		const look = () =>
			page.evaluate(() => {
				const pre = document.querySelector<HTMLElement>('.msg-ai .codeblock pre');
				const box = pre?.getBoundingClientRect();
				return { top: pre?.scrollTop ?? -1, room: pre ? pre.scrollHeight - pre.clientHeight : 0, fromEnd: pre ? pre.scrollHeight - pre.scrollTop - pre.clientHeight : -1, x: (box?.left ?? 0) + (box?.width ?? 0) / 2, y: (box?.top ?? 0) + (box?.height ?? 0) / 2 };
			});
		// The block follows its end while it grows.
		await expect.poll(async () => (await look()).room, { timeout: 20_000 }).toBeGreaterThan(200);
		await script(page, { delayMs: 80 });
		await expect.poll(async () => (await look()).fromEnd).toBeLessThan(4);
		// A wheel up stops the follow, and the block keeps the place the reader chose while it is drawn again.
		const start = await look();
		await page.mouse.move(start.x, start.y);
		await page.mouse.wheel(0, -120);
		await expect.poll(async () => (await look()).fromEnd).toBeGreaterThan(90);
		const tops: number[] = [];
		const ends: number[] = [];
		for (let index = 0; index < 8; index += 1) {
			const now = await look();
			tops.push(now.top);
			ends.push(now.fromEnd);
			await page.waitForTimeout(60);
		}
		expect(Math.min(...tops)).toBeGreaterThan(0);
		expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
		// The code goes on below the place of the reader.
		expect(Math.max(...ends)).toBeGreaterThan(Math.min(...ends));
		const pre = block.locator('pre');
		await pre.press('End');
		await expect.poll(async () => (await look()).fromEnd).toBeLessThan(4);
		const resumed = (await look()).room;
		await expect.poll(async () => (await look()).room).toBeGreaterThan(resumed + 40);
		expect((await look()).fromEnd).toBeLessThan(4);
		await pre.press('ArrowUp');
		// The block goes on growing until the key comes, so the place is measured from its end.
		await expect.poll(async () => (await look()).fromEnd).toBeGreaterThan(10);
		const left = await look();
		await expect.poll(async () => (await look()).room).toBeGreaterThan(left.room + 80);
		const paused = await look();
		expect(paused.top).toBeGreaterThan(0);
		expect(paused.top).toBeLessThanOrEqual(left.top);
		await script(page, { delayMs: 0 });
		await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 20_000 });
		expect((await look()).top).toBeCloseTo(paused.top, 0);
	});

	test('disabling scroll while writing leaves the code at its first line', async ({ page }) => {
		await openApp(page, 'settings/chat', { live: loaded() });
		const autoScroll = page.getByRole('switch', { name: 'גלילה אוטומטית בזמן כתיבה' });
		await autoScroll.uncheck();
		await expect(autoScroll).not.toBeChecked();
		await page.goto('/#/chat');
		await script(page, { reply: CODE, chunk: 40, delayMs: 50 });
		await send(page, 'כתוב קוד ארוך');
		const block = answers(page).locator('.codeblock');
		await expect(block).toHaveAttribute('data-long', 'true');
		await expect(answers(page)).toHaveClass(/streaming/);
		const pre = block.locator('pre');
		expect(await pre.evaluate((element) => element.scrollTop)).toBe(0);
		await expect(answers(page)).toContainText('line 70');
		expect(await pre.evaluate((element) => element.scrollTop)).toBe(0);
	});

	test('scrolling up in the conversation pauses the code until the reader returns to the end', async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 540 });
		await openChat(page);
		await script(page, { reply: CODE, chunk: 8, delayMs: 30 });
		await send(page, 'כתוב קוד ארוך');
		const pre = answers(page).locator('.codeblock pre');
		const position = () => pre.evaluate((element) => ({ top: element.scrollTop, room: element.scrollHeight - element.clientHeight }));
		await expect.poll(async () => (await position()).top).toBeGreaterThan(100);
		const [box, side] = [(await list(page).boundingBox())!, (await page.locator('.conv-list').boundingBox())!];
		await page.mouse.move(side.x - 12, box.y + box.height / 2);
		await page.mouse.wheel(0, -150);
		const end = page.getByRole('button', { name: 'להודעה האחרונה' });
		await expect(end).toBeVisible();
		const paused = await position();
		await expect.poll(async () => (await position()).room).toBeGreaterThan(paused.room + 60);
		expect((await position()).top).toBe(paused.top);
		await end.click();
		await expect.poll(async () => {
			const { top, room } = await position();
			return room - top;
		}).toBeLessThan(4);
	});

	test('the thinking has no scroll of its own: it grows with its text', async ({ page }) => {
		await openChat(page);
		const long = Array.from({ length: 60 }, (_, index) => `שלב ${index + 1} של המחשבה.`).join('\n\n');
		await script(page, { reasoning: long, reply: 'תשובה.', chunk: 40, delayMs: 5 });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('תשובה.');
		await answers(page).locator('.think').click();
		const body = answers(page).locator('.think-body');
		await expect(body).toContainText('שלב 60');
		const sizes = await body.evaluate((element) => ({ scroll: element.scrollHeight, client: element.clientHeight, overflow: getComputedStyle(element).overflowY, tab: element.getAttribute('tabindex') }));
		expect(sizes.scroll - sizes.client).toBeLessThanOrEqual(1);
		expect(sizes.overflow).toBe('visible');
		expect(sizes.tab).toBeNull();
	});
});

test.describe('Wave E rendering', () => {
	test('reasoning keeps its formatting, literals and manual disclosure through the first answer and reload', async ({ page }, info) => {
		await openChat(page);
		await wholeThinking(page);
		const literal = '<path d="M0 0 L4 4"/>';
		const answerLiteral = '<svg width="40" height="30"><path d="M0 0"/></svg>';
		const thinking = ['**מודגש** עם English ו-`code`', 'עוד שורה', '', '- רשימה', '- נוסחה $x^2$', '', literal, '', ...Array.from({ length: 60 }, (_, i) => `המשך ${i}`)].join('\n');
		await script(page, { reasoning: thinking, reply: `תשובה\n\n${answerLiteral}`, chunk: 5, delayMs: 36 });
		await send(page, 'שמור על העיצוב');
		const body = answers(page).locator('.think-body');
		const strong = body.locator('strong');
		await expect(strong).toBeVisible();
		const weight = () => strong.evaluate((element) => Number(getComputedStyle(element).fontWeight));
		await expect.poll(weight).toBeGreaterThanOrEqual(600);
		await expect(body).toContainText('עוד שורה');
		await strong.evaluate((element) => element.setAttribute('data-first-paint', 'yes'));
		await expect(body.getByText(literal, { exact: true })).toBeVisible();
		await expect(body.locator('ul li')).toHaveCount(2);
		await expect(body.locator('.katex').first()).toBeVisible();
		await expect(body.locator('code').first()).toHaveText('code');
		await expect(body.locator('path')).toHaveCount(0);
		await expect(answers(page)).toHaveClass(/streaming/);
		await page.screenshot({ path: info.outputPath('reasoning-stream.png') });
		const disclosure = answers(page).locator('.think');
		await disclosure.click();
		await expect(body).toBeHidden();
		await disclosure.click();
		await expect(body).toBeVisible();
		// The rest of the thinking and the answer are still to come.
		await expect(answers(page).locator('.body').getByText(answerLiteral, { exact: true })).toBeVisible({ timeout: 30_000 });
		await expect(answers(page).locator('.body svg, .body iframe')).toHaveCount(0);
		await expect(answers(page).locator('.body')).toContainText('תשובה');
		await expect(strong).toHaveAttribute('data-first-paint', 'yes');
		await expect.poll(weight).toBeGreaterThanOrEqual(600);
		await page.screenshot({ path: info.outputPath('reasoning-finished.png') });
		await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
		await page.reload();
		await answers(page).locator('.think').click();
		await expect(body.getByText(literal, { exact: true })).toBeVisible();
		await expect(strong).toHaveText('מודגש');
		await expect(answers(page).locator('.body').getByText(answerLiteral, { exact: true })).toBeVisible();
	});

	test('a 500-line stream keeps the same fold control and copies the full code', async ({ page, context }, info) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openChat(page, { locale: 'en', theme: 'dark' });
		const source = Array.from({ length: 500 }, (_, i) => `line ${i + 1} <tag> & value`).join('\n');
		await script(page, { reply: `Start\n\n\`\`\`text\n${source}\n\`\`\`\n\nDone.`, chunk: 96, delayMs: 60 });
		await send(page, 'Write the examples');
		const message = answers(page);
		const block = message.locator('.codeblock');
		const fold = block.locator('[data-fold]');
		await expect(fold).toBeVisible();
		await fold.evaluate((element) => element.setAttribute('data-original-control', 'yes'));
		await fold.focus();
		await expect(fold).toHaveAccessibleName('Full height');
		await expect(fold).toBeFocused();
		await expect(message).toHaveClass(/streaming/);
		await block.screenshot({ path: info.outputPath('code-folded-stream.png') });
		await fold.press('Enter');
		await expect(fold).toHaveAccessibleName('Collapse');
		await fold.press('Enter');
		const readClipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
		await block.getByRole('button', { name: 'Copy' }).click();
		await expect.poll(async () => (await readClipboard()).length).toBeGreaterThan(200);
		const partial = await readClipboard();
		expect(source.startsWith(partial)).toBe(true);
		await expect(message).toHaveClass(/streaming/);
		// The keyboard is on the button, so the end of the answer leaves it there.
		await page.keyboard.press('Tab');
		await fold.focus();
		await expect.poll(async () => (await block.locator('pre').textContent())?.includes('line 500'), { timeout: 20_000 }).toBe(true);
		await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 20_000 });
		await expect(fold).toHaveAttribute('data-original-control', 'yes');
		await expect(fold).toBeFocused();
		await expect(fold).toHaveAccessibleName('Full height');
		await block.getByRole('button', { name: 'Copy' }).click();
		await expect.poll(async () => (await readClipboard()) === source).toBe(true);
		await block.screenshot({ path: info.outputPath('code-folded-finished.png') });
	});

	const fence = (source: string) => '\x60\x60\x60mermaid\n' + source + '\n\x60\x60\x60';
	const valid = (label: string) => [
		`flowchart LR\nA["${label}"] --> B[End]`,
		`sequenceDiagram\nparticipant A as ${label}\nA->>B: Start`,
		`classDiagram\nclass A["${label}"]\nA <|-- B`,
		`stateDiagram-v2\nstate "${label}" as A\n[*] --> A\nA --> [*]`,
		`gantt\ntitle ${label}\ndateFormat YYYY-MM-DD\nWork :a1, 2026-01-01, 2d\nCheck :after a1, 1d`,
		`erDiagram\nA ||--o{ B : "${label}"`,
		`journey\ntitle ${label}\nsection Start\nContinue: 5: User`,
		`pie title ${label}\n"First" : 2\n"Second" : 3`,
		`timeline\ntitle ${label}\n2026 : Start\n2027 : Finish`,
		`gitGraph\ncommit id: "${label}"\nbranch dev\ncommit\ncheckout main\nmerge dev`
	];

	test('40 diagrams render labels across ten families, including an initially hidden diagram', async ({ page }, info) => {
		await openChat(page, { theme: 'dark' });
		for (const label of ['Build', 'תכנון', 'Test 2026', 'בדיקה QA']) {
			const diagrams = valid(label);
			const id = await seed(page, label, diagrams.map(fence).join('\n\n'), undefined, { reasoning: fence(diagrams[0]!) });
			await page.goto(`/#/chat/${id}`);
			const visible = answers(page).locator('.body .mermaid-block');
			await expect(visible.locator('.diagram-art svg')).toHaveCount(10, { timeout: 20_000 });
			for (const [index, diagram] of (await visible.all()).entries()) {
				await expect(diagram.locator('.diagram-art svg')).toContainText(label);
				expect(await diagram.locator('.diagram-art svg').evaluate((element) => element.getBoundingClientRect().height), `diagram ${index} ${label}`).toBeGreaterThan(20);
			}
			expect(await visible.first().locator('.diagram-art svg path[marker-end]').count()).toBeGreaterThan(0);
			const hidden = answers(page).locator('.think-body');
			await expect(hidden).toBeHidden();
			await expect(hidden.locator('.diagram-art svg')).toHaveCount(1);
			await answers(page).locator('.think').click();
			await expect(hidden.locator('.diagram-art svg')).toBeVisible();
			await expect(hidden.locator('.diagram-art svg')).toContainText(label);
			if (label === 'בדיקה QA') await hidden.screenshot({ path: info.outputPath('mermaid-reasoning.png') });
		}
	});

	test('ten malformed diagrams keep their exact source and report the failure, with copy and retry', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await openChat(page);
		const malformed = [
			'unsupportedDiagram\n  words', 'flowchart LR\n  A[unfinished', 'sequenceDiagram\n  A >> B', 'classDiagram\n  ???',
			'stateDiagram-v2\n  [*] ->', 'gantt\n  dateFormat YYYY-MM-DD\n  ???', 'erDiagram\n  A ||-- B',
			'pie\n  "First" : ???', 'flowchart LR\n  A --> B[unfinished', 'gitGraph\n  ???'
		];
		const id = await seed(page, 'מקור פגום', malformed.map(fence).join('\n\n') + '\n\n```mermaid\nflowchart LR\n  A --> B');
		await page.goto(`/#/chat/${id}`);
		const diagnosed = answers(page).locator('.mermaid-block[data-diagnosis="syntax"]');
		await expect(diagnosed).toHaveCount(10, { timeout: 20_000 });
		for (const [index, diagram] of (await diagnosed.all()).entries()) {
			expect(await diagram.locator('pre').textContent()).toBe(malformed[index] + '\n');
			await expect(diagram.getByRole('button', { name: 'נסה שוב' })).toBeVisible();
		}
		await expect(diagnosed.nth(1).locator('.diagram-failed')).toContainText(/שורה \d/);
		const first = diagnosed.first();
		const copy = first.getByRole('button', { name: 'העתקה' });
		const retry = first.getByRole('button', { name: 'נסה שוב' });
		// The buttons stand in the row that says what is wrong, between the head of the diagram and its source.
		const frame = (await first.locator('.diagram-head').boundingBox())!;
		const source = (await first.locator('pre').boundingBox())!;
		for (const button of [copy, retry]) {
			await expect(button).toHaveText('');
			await expect(button.locator('svg[aria-hidden="true"]')).toBeVisible();
			const box = (await button.boundingBox())!;
			expect(box.y - frame.y).toBeLessThan(box.height);
			expect(box.y + box.height).toBeLessThanOrEqual(source.y);
		}
		await copy.click();
		await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(malformed[0]);
		await retry.click();
		await expect(diagnosed).toHaveCount(10);
		const incomplete = answers(page).locator('.mermaid-block[data-diagnosis="incomplete"]');
		await expect(incomplete.locator('pre')).toContainText('A --> B');
		await expect(incomplete.getByRole('button', { name: 'נסה שוב' })).toHaveCount(0);
	});
});

test.describe('The experts and the drive only for a model made of experts (8.3.14)', () => {
	const timings = { predicted_n: 40, predicted_ms: 4000, predicted_per_second: 10, prompt_n: 20, prompt_ms: 300, cache_n: 0, drive_bytes: 64 * 1024 ** 2, expert_hit_rate: 0.75 };

	test('an answer of a MoE model shows them, an answer of a dense model does not, and the settings follow the model', async ({ page }) => {
		await openChat(page, { level: 'developer' });
		const moe = await seed(page, 'MoE', 'תשובה של מודל מומחים.', 'qwen3-30b-a3b', { timings });
		const dense = await seed(page, 'צפוף', 'תשובה של מודל צפוף.', 'gemma-3-12b', { timings });
		const card = page.locator('.msg-ai .engine-card');
		const settingsOpen = async () => {
			const toggle = page.locator('.chat-head [data-toggle="inspector"]');
			if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
		};

		await page.goto(`/#/chat/${moe}`);
		await expect(card).toContainText('10');
		await expect(card).toContainText('מהכונן');
		await expect(card).toContainText('75% מומחים בזיכרון');
		await settingsOpen();
		await expect(page.locator('.inspector').getByText('מומחים בזיכרון', { exact: true })).toBeVisible();
		await expect(page.locator('.inspector')).toContainText('קריאה מהכונן');

		await pushLive(page, { models: { data: [{ id: 'gemma-3-12b', status: { value: 'loaded' } }], stale: false } });
		await page.goto(`/#/chat/${dense}`);
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma 3 12B');
		await expect(card).toContainText('10');
		await expect(card).not.toContainText('מהכונן');
		await expect(card).not.toContainText('מומחים בזיכרון');
		await settingsOpen();
		await expect(page.locator('.inspector')).not.toContainText('מומחים בזיכרון');
		await expect(page.locator('.inspector')).not.toContainText('קריאה מהכונן');
		await expect(page.locator('.inspector')).toContainText('הקשר');
		expect(await axe(page)).toEqual([]);
	});
});

test.describe('the model picker with a long library (8.3.10)', () => {
	// 40 models, as a developer with a full drive has: the first ones are loaded, favorite or off.
	function library() {
		const families = ['Qwen3', 'Gemma 3', 'Llama 3.1', 'Mistral', 'Phi 4', 'DeepSeek R1', 'Granite', 'SmolLM'];
		const models = Array.from({ length: 40 }, (_, index) => {
			const family = families[index % families.length] ?? 'Qwen3';
			const size = 1 + index;
			return { id: `m${index}`, display_name: `${family} ${size}B`, path: `C:/Models/${family.replace(/ /g, '-')}-${size}B-Q4_K_M.gguf`, size_bytes: size * 0.2 * GB, favorite: index % 7 === 0, available: true, missing: false, draft_only: false, metadata: {} };
		});
		models.push({ id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * GB, favorite: true, available: true, missing: false, draft_only: false, metadata: {} });
		return { models, revision: 1, catalog_revision: 1 };
	}
	const picker = (page: Page) => page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });

	async function openPicker(page: Page) {
		await openChat(page, { live: { ...loaded(), library: library() } });
		await page.locator('.chat-head .model-chip').click();
		await expect(picker(page)).toBeVisible();
	}

	test('the list scrolls inside the window, and the panel stays in it, also at 640x360', async ({ page }) => {
		for (const size of [{ width: 1280, height: 800 }, { width: 640, height: 360 }]) {
			await page.setViewportSize(size);
			await openPicker(page);
			const list = picker(page).locator('.list');
			const box = await picker(page).boundingBox();
			expect(box).not.toBeNull();
			expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(size.height);
			expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
			expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
			// The last model can be reached with the wheel.
			await list.hover();
			await page.mouse.wheel(0, 5000);
			await expect(picker(page).locator('[data-model]').last()).toBeInViewport();
			await page.keyboard.press('Escape');
		}
	});

	test('the search field gets the focus, and finds by any part of the name', async ({ page }) => {
		await openPicker(page);
		const search = picker(page).getByRole('searchbox', { name: 'חיפוש מודל' });
		await expect(search).toBeFocused();
		await expect(picker(page).locator('[data-model]')).toHaveCount(41);
		await page.keyboard.type('gemma 18');
		await expect(picker(page).locator('[data-model]')).toHaveText([/Gemma 3 18B/]);
		await expect(picker(page).getByRole('status')).toHaveText('נמצא מודל אחד');
		await search.fill('gemma');
		await expect(picker(page).locator('[data-model]')).toHaveCount(5);
		await expect(picker(page).getByRole('status')).toHaveText('נמצאו 5 מודלים');
		// The file name counts too.
		await search.fill('Q4_K_M');
		await expect(picker(page).locator('[data-model]')).toHaveCount(41);
		await search.fill('אין כזה');
		await expect(picker(page)).toContainText('אין מודל בשם הזה.');
		await search.fill('mistral 4b');
		await expect(picker(page).locator('[data-model]')).toHaveText([/Mistral 4B/]);
		expect(await axe(page)).toEqual([]);
		// Enter chooses the first model found.
		await search.press('Enter');
		await expect(picker(page)).toBeHidden();
		await expect(page.locator('.chat-head .model-chip')).toContainText('Mistral 4B');
		// A new opening starts with an empty search.
		await page.locator('.chat-head .model-chip').click();
		await expect(picker(page).getByRole('searchbox')).toHaveValue('');
	});

	test('the arrows move between the models, and the focused one is in view', async ({ page }) => {
		await openPicker(page);
		await page.keyboard.press('ArrowDown');
		const first = picker(page).locator('[data-model]').first();
		await expect(first).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(picker(page).locator('[data-model]').nth(1)).toBeFocused();
		await page.keyboard.press('End');
		const last = picker(page).locator('[data-model]').last();
		await expect(last).toBeFocused();
		await expect(last).toBeInViewport();
		await page.keyboard.press('Home');
		await expect(first).toBeFocused();
		await expect(first).toBeInViewport();
		await page.keyboard.press('ArrowUp');
		await expect(picker(page).getByRole('searchbox')).toBeFocused();
		for (let index = 0; index < 30; index += 1) await page.keyboard.press('ArrowDown');
		const focused = picker(page).locator('[data-model]:focus');
		await expect(focused).toBeInViewport();
		const id = await focused.getAttribute('data-model');
		await page.keyboard.press('Enter');
		await expect(picker(page)).toBeHidden();
		const name = library().models.find((model) => model.id === id)?.display_name ?? '';
		await expect(page.locator('.chat-head .model-chip')).toContainText(name);
	});

	test('a short library has no search, and the focus starts on the loaded model', async ({ page }) => {
		await openChat(page);
		await page.locator('.chat-head .model-chip').click();
		await expect(picker(page).getByRole('searchbox')).toHaveCount(0);
		await expect(picker(page).locator('[aria-pressed="true"]')).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(picker(page).locator('[data-model="gemma-3-12b"]')).toBeFocused();
	});
});

test.describe('the parameters of the conversation (8.3.11)', () => {
	const inspector = (page: Page) => page.locator('.inspector');
	// The last request that writes: after an answer the window also asks the engine to read ahead (n_predict 0).
	const lastBody = async (page: Page) => ((await (await page.request.get('/api/test/chat')).json()) as { requests: { body: Record<string, unknown> }[] }).requests.filter(({ body }) => body.n_predict !== 0).at(-1)?.body ?? {};

	async function openInspector(page: Page) {
		const toggle = page.locator('.chat-head [data-toggle="inspector"]');
		if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
		await expect(inspector(page)).toBeVisible();
		// The groups that start closed.
		for (const id of ['length', 'structured', 'extended']) {
			const group = inspector(page).locator(`[data-group="${id}"]`);
			if (await group.count()) await group.locator('summary').click();
		}
	}

	test('every parameter has its name, the term of the engine and where its value comes from', async ({ page }) => {
		await openChat(page, { level: 'developer' });
		await openInspector(page);
		for (const [name, term, value] of [['טמפרטורה', 'Temperature', '0.8'], ['K העליונים', 'Top K', '40'], ['דגימת גרעין', 'Top P', '0.95'], ['הסתברות מינימלית', 'Min P', '0.05'], ['עונש חזרה', 'Repeat penalty', '1'], ['עונש נוכחות', 'Presence penalty', '0'], ['עונש תדירות', 'Frequency penalty', '0']] as const) {
			const row = inspector(page).locator(`[data-setting="${term}"]`);
			await expect(row.locator('.term')).toHaveText(term);
			await expect(row.getByRole('textbox', { name, exact: true })).toHaveValue(value);
			await expect(row.getByRole('slider', { name, exact: true })).toHaveAccessibleDescription(/הערך עכשיו: ברירת מחדל$/);
			await expect(row.getByRole('slider', { name, exact: true })).toHaveAttribute('aria-valuetext', value);
		}
		await expect(inspector(page).getByRole('textbox', { name: 'זרע אקראיות', exact: true })).toHaveAttribute('placeholder', 'אקראי');
		await expect(inspector(page)).toContainText('הקשר בשימוש');
		await expect(inspector(page).getByRole('link', { name: 'Qwen3 30B A3B' })).toHaveAttribute('href', '#/models/qwen3-30b-a3b');
		await expect(inspector(page).getByRole('textbox', { name: 'מחרוזות עצירה' })).toBeVisible();
		await expect(inspector(page).getByRole('textbox', { name: 'מבנה התשובה' })).toBeVisible();
		expect(await axe(page)).toEqual([]);
		// A slider that moved shows its own value, and the arrow brings the saved one back.
		const row = inspector(page).locator('[data-setting="Temperature"]');
		await row.getByRole('slider').focus();
		await page.keyboard.press('ArrowUp');
		await expect(row.getByRole('slider')).toHaveAccessibleDescription(/הערך עכשיו: שינוי שלך$/);
		await expect(row.getByRole('textbox')).toHaveValue('0.85');
		await row.getByRole('button', { name: 'החזרת טמפרטורה ל-0.8' }).click();
		await expect(row.getByRole('textbox')).toHaveValue('0.8');
		await expect(row.getByRole('slider')).toHaveAccessibleDescription(/הערך עכשיו: ברירת מחדל$/);
	});

	test('the values go to the engine, and a bad schema is not saved', async ({ page }) => {
		await openChat(page, { level: 'developer' });
		await openInspector(page);
		await inspector(page).getByRole('textbox', { name: 'K העליונים', exact: true }).fill('33');
		await inspector(page).getByRole('textbox', { name: 'זרע אקראיות', exact: true }).fill('42');
		await inspector(page).getByRole('textbox', { name: 'עונש נוכחות', exact: true }).fill('0.4');
		await inspector(page).getByRole('textbox', { name: 'עונש נוכחות', exact: true }).press('Enter');
		await inspector(page).getByRole('textbox', { name: 'מחרוזות עצירה' }).fill('END\n###');
		const schema = inspector(page).getByRole('textbox', { name: 'מבנה התשובה' });
		await schema.fill('{not json');
		await schema.blur();
		await expect(inspector(page).getByRole('alert')).toHaveText('זה לא אובייקט JSON תקין, ולכן הוא לא נשמר.');
		await expect(schema).toHaveAttribute('aria-invalid', 'true');
		await schema.fill('{"type": "object"}');
		await schema.blur();
		await expect(inspector(page).getByRole('alert')).toHaveCount(0);
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('שלום!');
		expect(await lastBody(page)).toMatchObject({ top_k: 33, seed: 42, presence_penalty: 0.4, stop: ['END', '###'], json_schema: { type: 'object' } });
		// The changes of the profile go away together, and every other setting has its own arrow.
		await inspector(page).getByRole('button', { name: 'ביטול השינויים' }).click();
		await expect(inspector(page).getByRole('textbox', { name: 'זרע אקראיות', exact: true })).toHaveValue('');
		await expect(inspector(page).getByRole('textbox', { name: 'K העליונים', exact: true })).toHaveValue('40');
		await inspector(page).locator('[data-group="length"]').getByRole('button', { name: 'חזרה לברירת המחדל שבהגדרות' }).click();
		await expect(inspector(page).getByRole('textbox', { name: 'מחרוזות עצירה' })).toHaveValue('');
	});

	test('the level of detail decides which groups show', async ({ page }) => {
		const groups = () => inspector(page).locator('[data-group]').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.group));
		const all = ['profile', 'system', 'thinking', 'sampling', 'length', 'structured', 'extended', 'model'];
		await openChat(page, { level: 'basic' });
		expect(await groups()).toEqual(all.filter((id) => id !== 'structured' && id !== 'extended'));
		await expect(inspector(page).locator('[data-group="sampling"] [data-setting]')).toHaveCount(1);
		await openChat(page, { level: 'advanced' });
		expect(await groups()).toEqual(all.filter((id) => id !== 'extended'));
		await expect(inspector(page).locator('[data-group="sampling"] [data-setting]')).toHaveCount(5);
		await openChat(page, { level: 'developer' });
		expect(await groups()).toEqual(all);
	});

	test('Settings > Chat has the stop strings and the length, and the sampling is in the profiles only', async ({ page }) => {
		await openApp(page, 'settings/chat', { level: 'developer', live: loaded() });
		const panel = page.locator('[data-panel="chat"]');
		await expect(panel.getByRole('textbox', { name: 'מחרוזות עצירה (Stop Strings)' })).toBeVisible();
		await expect(panel).not.toContainText('Top K');
		await expect(panel).not.toContainText('טמפרטורה');
		expect(await axe(page)).toEqual([]);
	});
});

test.describe('the send and stop buttons (8.3.6)', () => {
	// The contrast of two colors, as WCAG counts it.
	function contrast(one: number[], two: number[]): number {
		const light = (rgb: number[]) => {
			const [r = 0, g = 0, b = 0] = rgb.map((value) => {
				const c = value / 255;
				return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const [high, low] = [light(one), light(two)].sort((a, b) => b - a);
		return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
	}

	for (const theme of ['light', 'dark'] as const) {
		test(`the icon is about half of the button, clear and with a focus ring, in the ${theme} theme`, async ({ page }) => {
			await openChat(page, { theme });
			await script(page, { delayMs: 120, reply: 'תשובה ארוכה שנכתבת לאט, כדי לראות את כפתור העצירה.' });
			for (const state of ['send', 'stop'] as const) {
				if (state === 'stop') {
					await send(page, 'שאלה');
					await expect(sendButton(page)).toHaveAccessibleName('עצירה');
				}
				const look = await sendButton(page).evaluate((button) => {
					const icon = button.querySelector('svg')?.getBoundingClientRect();
					const style = getComputedStyle(button);
					const rgb = (value: string) => (value.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
					return { button: button.getBoundingClientRect().width, icon: icon?.width ?? 0, color: rgb(style.color), background: rgb(style.backgroundColor) };
				});
				expect(look.icon).toBeGreaterThanOrEqual(20);
				expect(look.icon / look.button).toBeGreaterThan(0.5);
				// Graphics need 3:1 (WCAG 1.4.11).
				expect(contrast(look.color, look.background)).toBeGreaterThanOrEqual(3);
			}
			await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול', { timeout: 15_000 });
			// The ring of the keyboard focus shows around the button: Tab moves to it from the message box.
			await composer(page).fill('x');
			await composer(page).focus();
			for (let index = 0; index < 12 && !(await sendButton(page).evaluate((button) => button === document.activeElement)); index += 1) await page.keyboard.press('Tab');
			const ring = await sendButton(page).evaluate((button) => {
				const style = getComputedStyle(button);
				return { focused: button.matches(':focus-visible'), outline: style.outlineStyle !== 'none' ? parseFloat(style.outlineWidth) || 0 : 0, shadow: style.boxShadow };
			});
			expect(ring.focused).toBe(true);
			expect(ring.outline >= 2 || ring.shadow !== 'none').toBe(true);
		});
	}
});
