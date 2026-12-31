// Wave UI-11, part 1: a copy of a conversation, a branch from an answer, the recycle bin, the search inside a conversation
// and the prompt library.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, said, type OpenOptions } from './helpers';

interface TestMessage {
	id: string;
	parent: string | null;
	children: string[];
	role: string;
	content: string;
	created_at: number;
	[key: string]: unknown;
}

const loaded = () => ({ models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false } });
const composer = (page: Page) => page.getByRole('textbox', { name: /^(הודעה|Message)$/ });
const toast = (page: Page) => page.locator('.toast:not([inert])');
const rows = (page: Page) => page.locator('.conv-row');
const dialog = (page: Page) => page.getByRole('dialog');
// The prompt library and the recycle bin stand in the place of the conversation.
const place = (page: Page) => page.locator('.chat-main .page');
// The name, the way back and the button of the place stand in the head of the chat.
const head = (page: Page) => page.locator('.chat-head');
const bar = (page: Page) => page.locator('.find-bar');

async function state(page: Page) {
	return (await (await page.request.get('/api/test/chat')).json()) as { conversations: { id: string; name: string; current: string; forked_from?: string; revision: number; messages: TestMessage[] }[]; trash: { id: string }[] };
}

// A chain of messages: a question, an answer, a question...
function chain(texts: readonly string[], extra: Record<number, Record<string, unknown>> = {}): TestMessage[] {
	return texts.map((content, index) => ({
		id: `m${index}`,
		parent: index ? `m${index - 1}` : null,
		children: index < texts.length - 1 ? [`m${index + 1}`] : [],
		role: index % 2 ? 'assistant' : 'user',
		content,
		created_at: 1000 + index,
		...(index % 2 ? { model: 'qwen3-30b-a3b', finish: 'stop' } : {}),
		...extra[index]
	}));
}

async function store(page: Page, name: string, messages: TestMessage[], extra: Record<string, unknown> = {}): Promise<string> {
	const response = await page.request.post('/api/conversations', { data: { name, model: 'qwen3-30b-a3b', settings: {}, messages, current: messages.at(-1)?.id, ...extra } });
	expect(response.ok()).toBe(true);
	return ((await response.json()) as { id: string }).id;
}

async function open(page: Page, route = 'chat', options: OpenOptions = {}) {
	await openApp(page, route, { live: loaded(), ...options });
}

async function menuOf(page: Page, name: string) {
	const row = rows(page).filter({ hasText: name });
	await row.hover();
	await row.getByRole('button', { name: /פעולות על/ }).click();
}

// Chooses a result of the search window.
async function searchFor(page: Page, words: string, name: string | RegExp) {
	await page.getByRole('button', { name: 'חיפוש בשיחות' }).click();
	await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill(words);
	await page.getByRole('option', { name }).click();
}

// The texts that the browser marks: every match, and the ones of the message that shows now.
const marks = (page: Page, now = false) => page.evaluate((key) => [...((CSS.highlights.get(key) ?? []) as Iterable<Range>)].map((range) => range.toString()), now ? 'spark-find-now' : 'spark-find');

// The first mark of the message that shows now is inside the list.
const markInView = (page: Page) =>
	page.evaluate(() => {
		const [first] = [...((CSS.highlights.get('spark-find-now') ?? []) as Iterable<Range>)];
		const box = document.querySelector('.msgs')!.getBoundingClientRect();
		const place = first?.getBoundingClientRect();
		return place !== undefined && place.height > 0 && place.top >= box.top && place.bottom <= box.bottom;
	});

test.describe('copies', () => {
	test('duplicates a whole conversation, and the copy is on its own', async ({ page }) => {
		await open(page);
		const id = await store(page, 'מתכון', chain(['שאלה', 'תשובה']), { pinned: true });
		await menuOf(page, 'מתכון');
		await page.getByRole('menuitem', { name: 'שכפול לשיחה חדשה' }).click();
		await expect(toast(page)).toContainText('נוצר עותק של השיחה.');
		await expect(rows(page)).toHaveCount(2);
		await toast(page).getByRole('button', { name: 'פתיחה' }).click();
		await expect(page.locator('.msg-ai')).toContainText('תשובה');
		const { conversations } = await state(page);
		const copy = conversations.find((item) => item.id !== id)!;
		expect(copy).toMatchObject({ name: 'עותק של מתכון', pinned: false });
		expect(copy.messages.map((message) => message.content)).toEqual(['שאלה', 'תשובה']);
		expect(copy.messages.map((message) => message.id)).not.toContain('m0');
		expect(page.url()).toContain(copy.id);
		await expect(page.locator('.branch-note')).toHaveCount(0);
	});

	test('does not duplicate while an answer is written', async ({ page }) => {
		await open(page);
		await page.request.post('/api/test/chat', { data: { holdAt: 2 } });
		await composer(page).fill('שאלה ארוכה');
		await composer(page).press('Enter');
		await expect(page.locator('.msg-ai')).toBeVisible();
		await menuOf(page, 'שאלה ארוכה');
		await page.getByRole('menuitem', { name: 'שכפול לשיחה חדשה' }).click();
		await expect(toast(page)).toContainText('המודל עוד כותב בשיחה הזו.');
		await page.request.post('/api/test/chat', { data: { holdAt: null } });
		await expect(page.locator('.send-btn.stop')).toHaveCount(0);
		await expect(rows(page)).toHaveCount(1);
	});

	test('a branch goes up to the answer, and leads back to the original', async ({ page }) => {
		await open(page);
		const id = await store(page, 'טיול', chain(['לאן?', 'לצפון', 'ומה לארוז?', 'נעליים']));
		await page.goto(`/#/chat/${id}`);
		await page.locator('.msg-ai').first().getByRole('button', { name: 'ענף חדש מהתשובה הזו' }).click();
		await expect(said(page)).toContainText('נפתח ענף חדש.');
		await expect(page.locator('.branch-note')).toContainText('ענף של "טיול", מהתשובה הזו.');
		await expect(page.locator('.msg-ai')).toHaveCount(1);
		await expect(page.locator('.msg-ai')).toContainText('לצפון');
		await expect(rows(page).filter({ hasText: 'ענף · טיול' }).locator('svg.pin')).toBeVisible();
		await expect(composer(page)).toBeFocused();
		const { conversations } = await state(page);
		expect(conversations.find((item) => item.id === id)?.messages).toHaveLength(4);
		expect(conversations.find((item) => item.forked_from === id)?.messages).toHaveLength(2);
		// The branch goes on without the original.
		await composer(page).fill('ומה בדרום?');
		await composer(page).press('Enter');
		await expect(page.locator('.msg-ai')).toHaveCount(2);
		await page.getByRole('link', { name: 'לשיחה המקורית' }).click();
		await expect(page).toHaveURL(new RegExp(`${id}$`));
		await expect(page.locator('.msg-ai')).toHaveCount(2);
		await expect(page.locator('.msg-ai').last()).toContainText('נעליים');
		// Without the original the note stays, with no link.
		await page.goBack();
		await page.request.delete(`/api/conversations/${id}`);
		await expect(page.locator('.branch-note')).toContainText('ענף של שיחה שכבר לא נמצאת ברשימה.');
		await expect(page.locator('.branch-note a')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
	});

	test('the right-click menu of an answer opens a branch too', async ({ page }) => {
		await open(page);
		await page.goto(`/#/chat/${await store(page, 'שיחה', chain(['א', 'ב']))}`);
		await page.locator('.msg-ai').click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'ענף חדש מהתשובה הזו' }).click();
		await expect(page.locator('.branch-note')).toBeVisible();
	});
});

test.describe('the recycle bin', () => {
	async function threeDeleted(page: Page) {
		const ids: string[] = [];
		for (const name of ['ראשונה', 'שנייה', 'שלישית']) {
			const id = await store(page, name, chain(['שאלה', 'תשובה']));
			await page.request.delete(`/api/conversations/${id}`);
			ids.push(id);
		}
		return ids;
	}

	test('restores a conversation and deletes one for good after a question', async ({ page }) => {
		await open(page);
		const ids = await threeDeleted(page);
		await page.request.post('/api/test/chat/age', { data: { id: ids[0], days: 28 } });
		await page.locator('.conv-foot').getByRole('link', { name: /סל המחזור/ }).click();
		const list = place(page).getByRole('list', { name: 'סל המחזור' }).getByRole('listitem');
		await expect(list).toHaveCount(3);
		await expect(list.filter({ hasText: 'שלישית' })).toContainText('נמחקה עכשיו · תימחק לצמיתות בעוד 30 ימים');
		await expect(list.filter({ hasText: 'ראשונה' })).toContainText('תימחק לצמיתות בעוד יומיים');
		expect(await axe(page)).toEqual([]);

		await place(page).getByRole('button', { name: 'שחזור של "שנייה"' }).click();
		await expect(said(page)).toContainText('השיחה שוחזרה');
		await expect(list).toHaveCount(2);
		await expect(rows(page)).toHaveCount(1);

		// Esc answers the question with no, and the screen stays.
		await place(page).getByRole('button', { name: 'מחיקה לצמיתות של "ראשונה"' }).click();
		await expect(place(page).getByRole('button', { name: 'מחיקה', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(place(page).getByRole('button', { name: 'מחיקה לצמיתות של "ראשונה"' })).toBeFocused();
		await expect(list).toHaveCount(2);
		await page.keyboard.press('Enter');
		await page.keyboard.press('Enter');
		await expect(said(page)).toContainText('"ראשונה" נמחקה לצמיתות.');
		await expect(list).toHaveCount(1);
		await expect(place(page).getByRole('button', { name: 'שחזור של "שלישית"' })).toBeFocused();
		expect((await state(page)).trash.map((item) => item.id)).toEqual([ids[2]]);
	});

	test('empties the whole bin after a question', async ({ page }) => {
		await open(page);
		await threeDeleted(page);
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('סל המחזור');
		await page.keyboard.press('Enter');
		await head(page).getByRole('button', { name: 'ריקון הסל' }).click();
		const question = page.getByRole('alertdialog', { name: 'ריקון הסל' });
		await expect(question).toContainText('למחוק לצמיתות את כל 3 השיחות שבסל?');
		await question.getByRole('button', { name: 'ביטול' }).click();
		await expect(question).toHaveCount(0);
		await expect(head(page).getByRole('button', { name: 'ריקון הסל' })).toBeFocused();
		expect((await state(page)).trash).toHaveLength(3);
		await head(page).getByRole('button', { name: 'ריקון הסל' }).click();
		await question.getByRole('button', { name: 'מחיקת הכול' }).click();
		await expect(said(page)).toContainText('הסל רוקן. 3 שיחות נמחקו לצמיתות.');
		await expect(place(page).getByRole('heading', { name: 'הסל ריק' })).toBeVisible();
		await expect(head(page).getByRole('button', { name: 'ריקון הסל' })).toHaveCount(0);
		await expect(head(page).getByRole('link', { name: 'חזרה' })).toBeFocused();
		expect((await state(page)).trash).toHaveLength(0);
	});

	test('does not delete a conversation that another window restored', async ({ page }) => {
		await open(page);
		const [id] = await threeDeleted(page);
		await page.locator('.conv-foot').getByRole('link', { name: /סל המחזור/ }).click();
		await place(page).getByRole('button', { name: 'מחיקה לצמיתות של "ראשונה"' }).click();
		// The window did not hear about it yet.
		await page.route('**/api/conversations', (route) => route.abort());
		await page.request.post(`/api/conversations/${id}/restore`);
		await place(page).getByRole('button', { name: 'מחיקה', exact: true }).click({ timeout: 2000 }).catch(() => undefined);
		await page.unroute('**/api/conversations');
		expect((await state(page)).conversations.map((item) => item.id)).toContain(id);
	});

	test('the settings choose how long, and ask before conversations go', async ({ page }) => {
		await open(page, 'settings/privacy');
		const ids = await threeDeleted(page);
		await page.request.post('/api/test/chat/age', { data: { id: ids[0], days: 12 } });
		await page.request.post('/api/test/chat/age', { data: { id: ids[1], days: 9 } });
		await expect(page.getByText('יש בסל 3 שיחות.')).toBeVisible();
		const days = page.getByRole('combobox', { name: 'סל המחזור' });
		await expect(days).toHaveValue('30');
		const saved = async () => ((await (await page.request.get('/api/application')).json()) as { trash_days: number }).trash_days;
		await days.selectOption('7');
		await expect(page.getByRole('alertdialog')).toContainText('שתי שיחות נמצאות בסל כבר יותר מ-7 ימים.');
		await page.getByRole('alertdialog').getByRole('button', { name: 'ביטול' }).click();
		await expect(days).toHaveValue('30');
		expect(await saved()).toBe(30);
		await days.selectOption('0');
		await expect.poll(saved).toBe(0);
		await days.selectOption('7');
		await page.getByRole('alertdialog').getByRole('button', { name: 'לקצר ולמחוק' }).click();
		await expect.poll(saved).toBe(7);
		await expect(days).toHaveValue('7');
		await page.getByRole('button', { name: 'פתיחה' }).click();
		await expect(place(page)).toContainText('נשארת כאן 7 ימים');
	});

	test('the settings show the copy from before the update, or why it is not there', async ({ page }) => {
		await open(page, 'settings/privacy');
		await expect(page.getByText('עותק מלפני העדכון')).toHaveCount(0);
		const application = (await (await page.request.get('/api/application')).json()) as Record<string, unknown>;
		await pushLive(page, { application: { ...application, copy_status: { done: true, folder: 'C:\\SparkEdge\\before-ui-11', error: '' } } });
		await expect(page.getByText('עותק מלפני העדכון')).toBeVisible();
		await pushLive(page, { application: { ...application, copy_status: { done: false, folder: '', error: 'no space' } } });
		await expect(page.getByText('העותק עוד לא נשמר: no space.')).toBeVisible();
	});
});

test.describe('the search inside a conversation', () => {
	const long = Array.from({ length: 160 }, (_, index) => `${index % 2 ? 'תשובה' : 'שאלה'} מספר ${index}. ${'מילים רבות שממלאות את השורה. '.repeat(8)}`);

	test('opens at the first message with the words, and goes to the others', async ({ page }) => {
		await open(page);
		const texts = [...long];
		texts[10] += ' **סביבון** ראשון';
		texts[81] += ' סְבִיבוֹן מנוקד';
		texts[150] += ' סביבון וגם סביבון';
		await store(page, 'שיחה ארוכה', chain(texts));
		await page.getByRole('button', { name: 'חיפוש בשיחות' }).click();
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('סביבון');
		await expect(page.getByRole('option')).toContainText('ב-3 הודעות');
		await page.keyboard.press('Enter');
		await expect(bar(page)).toContainText('הודעה 1 מתוך 3');
		await expect(bar(page).getByRole('button', { name: 'להתאמה הבאה' })).toBeFocused();
		await expect.poll(() => marks(page, true)).toEqual(['סביבון']);
		await expect.poll(() => markInView(page)).toBe(true);
		expect(await axe(page)).toEqual([]);

		await page.keyboard.press('Enter');
		await expect(bar(page)).toContainText('הודעה 2 מתוך 3');
		await expect.poll(() => marks(page, true)).toEqual(['סְבִיבוֹן']);
		await expect.poll(() => markInView(page)).toBe(true);
		await page.keyboard.press('Enter');
		await expect.poll(() => marks(page, true)).toEqual(['סביבון', 'סביבון']);
		await expect.poll(() => markInView(page)).toBe(true);
		// After the last one comes the first one, and back.
		await page.keyboard.press('Enter');
		await expect(bar(page)).toContainText('הודעה 1 מתוך 3');
		await expect.poll(() => markInView(page)).toBe(true);
		await bar(page).getByRole('button', { name: 'להתאמה הקודמת' }).click();
		await expect(bar(page)).toContainText('הודעה 3 מתוך 3');
		await page.keyboard.press('Escape');
		await expect(bar(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
		expect(await marks(page)).toEqual([]);
	});

	test('shows an older version of an answer that has the words, and does not save the choice', async ({ page }) => {
		await open(page);
		const messages = chain(['שאלה', 'גרסה עם סביבון', 'עוד', 'סוף']);
		messages[0]!.children.push('v2');
		messages.push({ id: 'v2', parent: 'm0', children: [], role: 'assistant', content: 'גרסה חדשה', created_at: 2000, model: 'qwen3-30b-a3b', finish: 'stop' });
		const id = await store(page, 'גרסאות', messages);
		await searchFor(page, 'סביבון', /גרסאות/);
		await expect(page.locator('.msg-ai').first()).toContainText('גרסה עם סביבון');
		await expect(page.locator('.msg-ai')).toHaveCount(2);
		await expect.poll(() => marks(page, true)).toEqual(['סביבון']);
		// The whole conversation is in view, so there is no way to its end.
		await expect(page.locator('.to-end')).toHaveCount(0);
		expect((await state(page)).conversations.find((item) => item.id === id)).toMatchObject({ current: 'v2', revision: 1 });
	});

	test('finds the name of an attached file, and opens the result of a tool', async ({ page }) => {
		await open(page);
		await store(page, 'קבצים', chain(['קרא את זה', 'קראתי'], { 0: { extra: [{ type: 'text', name: 'Budget.txt', text: 'x' }] } }));
		await page.getByRole('button', { name: 'חיפוש בשיחות' }).click();
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('budget');
		await expect(page.getByRole('option')).toContainText('בשם של קובץ מצורף:');
		await page.keyboard.press('Enter');
		await expect.poll(() => marks(page, true)).toEqual(['Budget']);
		const call = { id: 'c1', type: 'function', function: { name: 'computer_status', arguments: '{}' } };
		await store(page, 'כלי', [
			{ id: 'q', parent: null, children: ['a'], role: 'user', content: 'מה המצב?', created_at: 1 },
			{ id: 'a', parent: 'q', children: ['t'], role: 'assistant', content: '', created_at: 2, finish: 'tool_calls', tool_calls: [call] },
			{ id: 't', parent: 'a', children: ['e'], role: 'tool', content: 'Free memory: PLENTY', created_at: 3, tool_call_id: 'c1', tool: { state: 'done' } },
			{ id: 'e', parent: 't', children: [], role: 'assistant', content: 'הכול טוב', created_at: 4, finish: 'stop' }
		]);
		await searchFor(page, 'plenty', /כלי/);
		await expect(page.locator('.tool-card')).toHaveAttribute('aria-expanded', 'true');
		await expect.poll(() => marks(page, true)).toEqual(['PLENTY']);
	});

	test('a match in the name only opens the conversation as usual', async ({ page }) => {
		await open(page);
		await store(page, 'סביבון', chain(['שאלה', 'תשובה']));
		await searchFor(page, 'סביבון', /סביבון/);
		await expect(page.locator('.msg-ai')).toContainText('תשובה');
		await expect(bar(page)).toHaveCount(0);
	});

	test('closes with another conversation, and starts again on the open one', async ({ page }) => {
		await open(page);
		const other = await store(page, 'אחרת', chain(['א', 'ב']));
		const id = await store(page, 'שיחה', chain(['שאלה', 'סביבון', 'כד', 'קטן']));
		await searchFor(page, 'סביבון', /שיחה/);
		await expect(bar(page)).toBeVisible();
		await searchFor(page, 'קטן', /שיחה/);
		await expect(bar(page).locator('.words')).toHaveText('קטן');
		await expect(bar(page).getByRole('button', { name: 'להתאמה הבאה' })).toBeFocused();
		await expect.poll(() => marks(page, true)).toEqual(['קטן']);
		// Typing writes in the message box.
		await page.keyboard.type('yes');
		await expect(composer(page)).toHaveValue('yes');
		await go(page, `chat/${other}`);
		await expect(page.locator('.msg-ai')).toHaveCount(1);
		await expect(bar(page)).toHaveCount(0);
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai')).toHaveCount(2);
		await expect(bar(page)).toHaveCount(0);
	});
});

test.describe('the prompt library', () => {
	const cards = (page: Page) => place(page).locator('[data-prompt]');
	const openLibrary = (page: Page) => page.locator('.conv-foot').getByRole('link', { name: 'ספריית הנחיות' }).click();

	test('has the examples, and finds and filters them', async ({ page }) => {
		await open(page);
		await openLibrary(page);
		await expect(cards(page)).toHaveCount(6);
		await expect(cards(page).first()).toContainText('סיכום בחמש נקודות');
		await expect(cards(page).first().locator('kbd')).toHaveText('/סיכום');
		await expect(place(page).getByRole('textbox', { name: 'חיפוש הנחיה' })).toBeFocused();
		expect(await axe(page)).toEqual([]);
		await place(page).getByRole('button', { name: 'קוד', exact: true }).click();
		await expect(cards(page)).toHaveCount(2);
		await place(page).getByRole('button', { name: 'שלי', exact: true }).click();
		await expect(place(page)).toContainText('לא נמצאו הנחיות.');
		await place(page).getByRole('button', { name: 'הכול', exact: true }).click();
		await place(page).getByRole('textbox', { name: 'חיפוש הנחיה' }).fill('נמען');
		await expect(cards(page)).toHaveCount(1);
	});

	test('writes, changes, deletes and brings back a prompt', async ({ page }) => {
		await open(page);
		await openLibrary(page);
		await expect(cards(page)).toHaveCount(6);
		await head(page).getByRole('button', { name: 'הנחיה חדשה' }).click();
		const field = (name: string) => place(page).getByRole('textbox', { name, exact: true });
		await expect(field('שם')).toBeFocused();
		await place(page).getByRole('button', { name: 'שמירה' }).click();
		await expect(place(page).getByRole('alert')).toHaveText('צריך שם וטקסט להנחיה.');
		await field('שם').fill('תשובה ללקוח');
		await field('הטקסט').fill('כתוב ל{{שם}}');
		await field('קיצור אחרי /').fill('/מייל');
		await place(page).getByRole('button', { name: 'שמירה' }).click();
		await expect(place(page).getByRole('alert')).toContainText(/הקיצור \u2068\/מייל\u2069 כבר שייך להנחיה "מייל קצר ומנומס"\./);
		await expect(field('קיצור אחרי /')).toBeFocused();
		await field('קיצור אחרי /').fill('');
		await field('קיצור אחרי /').press('Enter');
		await expect(said(page)).toContainText(/הקלד \u2068\/תשובה\u2069 בתיבת הכתיבה/);
		await expect(cards(page)).toHaveCount(7);
		await expect(cards(page).first()).toContainText('שלי');
		await expect(head(page).getByRole('button', { name: 'הנחיה חדשה' })).toBeFocused();

		await place(page).getByRole('button', { name: 'עריכת "תשובה ללקוח"' }).click();
		await field('שם').fill('תשובה מהירה');
		// Another window changes it first.
		const { prompts } = (await (await page.request.get('/api/prompts')).json()) as { prompts: { id: string; revision: number }[] };
		await page.request.put(`/api/prompts/${prompts[0]!.id}`, { data: { name: 'אחר', shortcut: 'תשובה', kind: 'writing', text: 'אחר', revision: prompts[0]!.revision } });
		await expect(async () => {
			await place(page).getByRole('button', { name: 'שמירה' }).click();
			await expect(cards(page).first()).toContainText('תשובה מהירה', { timeout: 500 });
		}).toPass();
		await expect(cards(page).first()).toContainText('כתוב ל{{שם}}');

		await place(page).getByRole('button', { name: 'מחיקת "תשובה מהירה"' }).click();
		await expect(cards(page)).toHaveCount(6);
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(cards(page)).toHaveCount(7);
		await expect(cards(page).first()).toContainText('תשובה מהירה');
	});

	test('Esc leaves the form, and the arrow leaves the library', async ({ page }) => {
		await open(page);
		await openLibrary(page);
		await head(page).getByRole('button', { name: 'הנחיה חדשה' }).click();
		await page.keyboard.press('Escape');
		await expect(place(page).locator('form')).toHaveCount(0);
		await expect(place(page)).toBeVisible();
		await head(page).getByRole('link', { name: 'חזרה' }).click();
		await expect(place(page)).toHaveCount(0);
		await expect(page).toHaveURL(/#\/chat$/);
	});

	test('a prompt with variables is filled and goes before the text in the box', async ({ page }) => {
		await open(page);
		await composer(page).fill('הטקסט שלי');
		await page.locator('.composer').getByRole('button', { name: 'ספריית הנחיות' }).click();
		const card = cards(page).filter({ hasText: 'תרגום ששומר על הטון' });
		await card.getByRole('button', { name: 'שימוש בהנחיה "תרגום ששומר על הטון"' }).click();
		await expect(card.getByRole('textbox', { name: 'שפה' })).toBeFocused();
		await page.keyboard.type('צרפתית');
		await page.keyboard.press('Enter');
		await expect(place(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
		await expect(composer(page)).toHaveValue(/^תרגם לצרפתית את הטקסט הבא\.[^]*\n\nהטקסט שלי$/);
	});

	test('from another screen the prompt goes to the message box of the chat', async ({ page }) => {
		await open(page, 'models');
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('ספריית');
		await page.keyboard.press('Enter');
		await cards(page).filter({ hasText: 'הודעת commit' }).getByRole('button', { name: /שימוש/ }).click();
		await expect(composer(page)).toHaveValue(/^כתוב הודעת commit/);
		await expect(composer(page)).toBeFocused();
		expect((await state(page)).conversations).toHaveLength(0);
	});

	test('"/" offers the prompts, and a missing value stays to be written', async ({ page }) => {
		await open(page);
		await composer(page).press('/');
		const options = page.locator('.slash').getByRole('option');
		await expect(options).toHaveCount(6);
		await expect(options.last()).toContainText('ועוד הנחיה אחת בספרייה');
		await expect(options.first().locator('kbd')).toHaveCSS('direction', 'rtl');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.type('סק');
		await expect(options).toHaveCount(2);
		await page.keyboard.press('Enter');
		await expect(dialog(page).getByRole('textbox', { name: 'שפת תכנות' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(dialog(page)).toHaveCount(0);
		await expect(composer(page)).toHaveValue(/^עבור על הקוד הבא ב-\{\{שפת תכנות\}\}\./);
		await expect(composer(page)).toBeFocused();
		expect(await composer(page).evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('{{שפת תכנות}}');
		await page.keyboard.type('Rust');
		await expect(composer(page)).toHaveValue(/^עבור על הקוד הבא ב-Rust\./);
		expect((await state(page)).conversations).toHaveLength(0);
	});

	test('"/" and a word that no prompt has', async ({ page }) => {
		await open(page);
		await composer(page).fill('/אאא');
		await expect(page.locator('.slash')).toContainText('אין הנחיה שמתחילה ב-/אאא.');
		await page.keyboard.press('Enter');
		await expect(head(page).getByRole('heading', { name: 'ספריית הנחיות' })).toBeVisible();
		await head(page).getByRole('link', { name: 'חזרה' }).click();
		await expect(composer(page)).toBeFocused();
	});

	test('the window of a quick question has the prompts without the library', async ({ page }) => {
		await openApp(page, 'quick', { live: loaded() }).catch(() => undefined);
		await expect(composer(page)).toBeVisible();
		await composer(page).press('/');
		await expect(page.locator('.slash').getByRole('option')).toHaveCount(5);
		await expect(page.locator('.slash')).not.toContainText('בספרייה');
		await page.keyboard.press('Enter');
		await expect(composer(page)).toHaveValue(/^סכם את הטקסט הבא/);
	});

	test('a backup brings its prompts back, without the ones that are there', async ({ page }) => {
		await open(page, 'settings/privacy');
		const prompt = (id: string, shortcut: string) => ({ id, name: `הנחיה ${shortcut}`, shortcut, kind: 'writing', text: 'טקסט', example: false, created_at: 5, revision: 1 });
		const lines = [{ type: 'spark-edge-conversations', version: 1 }, { type: 'prompt', prompt: prompt('p1', 'חדשה') }, { type: 'prompt', prompt: prompt('p2', 'מייל') }];
		await page.locator('[data-import]').setInputFiles({ name: 'backup.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(lines.map((line) => JSON.stringify(line)).join('\n')) });
		await expect(dialog(page).getByRole('checkbox', { name: 'גם שתי הנחיות מהספרייה' })).toBeChecked();
		await dialog(page).getByRole('button', { name: 'ייבוא', exact: true }).click();
		await expect(toast(page)).toContainText('הנחיה אחת נוספה לספרייה. הנחיה אחת כבר קיימת, ולכן לא נוספה.');
		expect(((await (await page.request.get('/api/prompts')).json()) as { prompts: unknown[] }).prompts).toHaveLength(7);
	});
});

for (const theme of ['light', 'dark'] as const) {
	test(`the new parts in English, ${theme}`, async ({ page }) => {
		await open(page, 'chat', { locale: 'en', theme });
		const id = await store(page, 'Trip', chain(['Where to?', 'To the north']));
		await page.request.delete(`/api/conversations/${await store(page, 'Old', chain(['a', 'b']))}`);
		await page.goto(`/#/chat/${id}`);
		await page.getByRole('button', { name: 'New branch from this answer' }).click();
		await expect(page.locator('.branch-note')).toContainText('A branch of "Trip", from this answer.');
		await page.getByRole('button', { name: 'Search conversations' }).click();
		await page.getByRole('combobox', { name: 'Search and commands' }).fill('north');
		await page.getByRole('option').first().click();
		await expect(bar(page)).toContainText('Message 1 of 1');
		await expect.poll(() => marks(page, true)).toEqual(['north']);
		expect(await axe(page)).toEqual([]);
		await page.locator('.conv-foot').getByRole('link', { name: /Recycle bin/ }).click();
		await expect(place(page)).toContainText('will be deleted for good in 30 days');
		expect(await axe(page)).toEqual([]);
		await page.locator('.conv-foot').getByRole('link', { name: 'Prompt library' }).click();
		await expect(place(page).locator('[data-prompt]')).toHaveCount(6);
		expect(await axe(page)).toEqual([]);
	});
}
