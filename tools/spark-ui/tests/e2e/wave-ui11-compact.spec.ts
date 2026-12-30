// Wave UI-11, part 2: the summary of a long conversation, by itself and by hand, and what happens when nothing fits.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, said } from './helpers';
import { addProject, ask, composer, isSummary, menuOf, note, open, script, state, store, toast, type Sent } from './ui11-helpers';
import { cards, open as openWithTools } from './tools-helpers';

const long = (words: number) => 'word '.repeat(words);
const status = (page: Page) => page.locator('.gen-status');
const answers = (page: Page) => page.locator('.msg-ai');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'אין מספיק מקום בהקשר' });
const ready = (page: Page) => expect(page.locator('.send-btn')).toHaveAccessibleName('הקלטת קול');
// The messages without the system message, which tells the model where it runs.
const talk = (sent: Sent | undefined) => (sent?.body.messages ?? []).filter((message) => message.role !== 'system');
const summarized = async (page: Page) => (await state(page)).conversations[0]?.messages.find((message) => message.compact);

async function openWith(page: Page, texts: readonly string[], values: Record<string, unknown> = {}, options: Parameters<typeof open>[1] = {}, extra: Record<string, unknown> = {}) {
	await open(page, options);
	await script(page, values);
	const id = await store(page, 'ארוכה', texts, extra);
	await show(page, id);
	return id;
}

// Opens a conversation in a page that starts again, as the page asks only once how much the model can hold.
async function show(page: Page, id: string) {
	await go(page, `chat/${id}`);
	await expect(page).toHaveURL(new RegExp(id));
	await page.reload();
	await expect(page.locator('.msg-user').first()).toBeVisible();
}

const compactNow = async (page: Page) => {
	await menuOf(page, 'ארוכה');
	await page.getByRole('menuitem', { name: 'דחיסת השיחה' }).click();
};

test.describe('by hand', () => {
	test('the note shows the summary, and the next message starts from it', async ({ page }) => {
		await openWith(page, [long(500), long(500), 'last question', 'last answer'], { summary: '## Goal\n\nWrite a **book**.' });
		await compactNow(page);
		await expect(note(page)).toContainText('השיחה נדחסה');
		await expect(said(page)).toContainText(/ההקשר בשימוש ירד מ-.+ ל-.+ טוקנים/);
		// It stands where the conversation was at that moment, after the messages that stayed word for word.
		const order = () => page.locator('.msg-user, .msg-ai, .compact-note').evaluateAll((items) => items.map((item) => item.className.split(' ')[0]));
		expect(await order()).toEqual(['msg-user', 'msg-ai', 'msg-user', 'msg-ai', 'compact-note']);
		await note(page).getByRole('button', { name: 'השיחה נדחסה' }).click();
		await expect(note(page)).toContainText('והאחרונות שבהן נשארו מילה במילה');
		await expect(note(page).locator('.compact-sum strong')).toHaveText('book');
		await note(page).getByRole('button', { name: 'השיחה נדחסה' }).click();
		await expect(note(page).locator('.compact-sum')).toBeHidden();
		await ask(page, 'next');
		await expect(answers(page)).toHaveCount(3);
		await ready(page);
		expect(await order()).toEqual(['msg-user', 'msg-ai', 'msg-user', 'msg-ai', 'compact-note', 'msg-user', 'msg-ai']);
		const { requests } = await state(page);
		const sent = talk(requests.at(-1));
		expect(sent.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
		expect(sent[0]?.content).toMatch(/^This conversation was compacted[\s\S]*Write a \*\*book\*\*\.\n\nlast question$/);
	});

	test('it can be written again and undone, and a reload keeps it', async ({ page }) => {
		await openWith(page, [long(500), long(500), 'q', 'a'], { summary: 'first try' });
		await compactNow(page);
		await expect(note(page)).toBeVisible();
		await page.reload();
		await note(page).getByRole('button', { name: 'השיחה נדחסה' }).click();
		await expect(note(page)).toContainText('first try');
		await script(page, { summary: 'second try' });
		await note(page).getByRole('button', { name: 'סיכום מחדש' }).click();
		await expect(note(page)).toContainText('second try');
		await expect(said(page)).toContainText('הסיכום נכתב מחדש');
		// The model reads the messages again for it, and not the first summary.
		const again = (await state(page)).requests.filter(isSummary).at(-1);
		expect(JSON.stringify(again?.body.messages)).not.toContain('first try');
		await note(page).getByRole('button', { name: 'ביטול הדחיסה' }).click();
		await expect(note(page)).toHaveCount(0);
		await expect.poll(() => summarized(page)).toBeUndefined();
	});

	test('the user can stop it, and nothing changes', async ({ page }) => {
		await openWith(page, [long(500), long(500), 'q', 'a'], { holdAt: 2 });
		await compactNow(page);
		await expect(status(page)).toContainText(/מסכם את השיחה: נכתבו \d+ טוקנים/);
		await expect(answers(page).last().getByRole('button', { name: 'ענף חדש מהתשובה הזו' })).toBeVisible();
		await page.getByRole('button', { name: 'עצירת הסיכום' }).click();
		await expect(said(page)).toContainText('הדחיסה נעצרה, והשיחה לא השתנתה');
		await expect(note(page)).toHaveCount(0);
		await ready(page);
		expect(await summarized(page)).toBeUndefined();
	});

	test('says when there is nothing to summarize, when it failed, and when no model is loaded', async ({ page }) => {
		await openWith(page, ['q', 'a']);
		await compactNow(page);
		await expect(toast(page)).toContainText('עוד אין מה לדחוס');
		await expect(toast(page)).toContainText('דחיסה משתלמת מ-1K');
		expect((await state(page)).requests).toHaveLength(0);
		const id = await store(page, 'אחרת', [long(500), long(500), 'q', 'a']);
		await script(page, { summaryFinish: 'length' });
		await menuOf(page, 'אחרת');
		await page.getByRole('menuitem', { name: 'דחיסת השיחה' }).click();
		// It opens the conversation first, so its progress shows.
		await expect(page).toHaveURL(new RegExp(id));
		await expect(toast(page).last()).toContainText('הדחיסה לא הצליחה, והשיחה לא השתנתה. הסיכום יצא ארוך מדי ונקטע באמצע.');
		await expect(note(page)).toHaveCount(0);
		await page.request.post('/api/test/live', { data: { models: { data: [], stale: false } } });
		await expect(page.locator('.engine-strip')).toContainText('אין מודל טעון');
		await menuOf(page, 'אחרת');
		await page.getByRole('menuitem', { name: 'דחיסת השיחה' }).click();
		await expect(page.locator('.ask[role=status]')).toContainText('כדי לסכם את השיחה צריך מודל טעון');
	});

	test('a summary that saves almost nothing is not kept', async ({ page }) => {
		await openWith(page, [long(500), long(500), 'q', 'a'], { summary: long(950), chunk: 100 });
		await compactNow(page);
		await expect(toast(page)).toContainText('לא חסך מספיק מקום');
		await expect(toast(page)).toContainText('השיחה לא השתנתה');
		await expect(note(page)).toHaveCount(0);
		await ready(page);
		expect(await summarized(page)).toBeUndefined();
	});

	test('a second summary has the first one inside, and the older note says so', async ({ page }) => {
		await openWith(page, [long(500), long(500), 'q1', 'a1', long(500), long(500)], { summary: 'one' });
		await compactNow(page);
		await expect(note(page)).toHaveCount(1);
		await script(page, { reply: long(500), chunk: 200 });
		await ask(page, 'q3');
		await expect(answers(page)).toHaveCount(4);
		await ready(page);
		await ask(page, 'q4');
		await expect(answers(page)).toHaveCount(5);
		await ready(page);
		await script(page, { summary: 'two' });
		await compactNow(page);
		await expect(note(page)).toHaveCount(2);
		for (const item of await note(page).all()) await item.getByRole('button', { name: 'השיחה נדחסה' }).click();
		await expect(note(page).first()).toContainText('נכללו בסיכום חדש יותר');
		await expect(note(page).first().getByRole('button', { name: 'ביטול הדחיסה' })).toHaveCount(0);
		await expect(note(page).last().getByRole('button', { name: 'ביטול הדחיסה' })).toBeVisible();
		const asked = JSON.stringify((await state(page)).requests.filter(isSummary).at(-1)?.body.messages);
		expect(asked).toContain('Summary of the earlier exchange');
	});
});

test.describe('by itself', () => {
	// The test engine counts a token for four letters, so these two take 6,500 of 8,000.
	const full = { nCtx: 8000, summary: 'short summary' };
	const texts = [long(2600), long(2600)];

	test('before a message, when the conversation almost fills the context', async ({ page }) => {
		await openWith(page, texts, { ...full, holdAt: 1 });
		await ask(page, 'new question');
		await expect(status(page)).toContainText('מסכם את השיחה');
		await script(page, { holdAt: null });
		await expect(answers(page)).toHaveCount(2);
		await ready(page);
		await expect(note(page)).toBeVisible();
		const { requests } = await state(page);
		expect(requests.map(isSummary)).toEqual([true, false]);
		// The new message is sent as it is, after the summary.
		expect(talk(requests[1])).toEqual([{ role: 'user', content: expect.stringMatching(/short summary\n\nnew question(\n<now>.*<\/now>)?$/) }]);
		expect((await summarized(page))?.id).toBe('m1');
	});

	test('stopping the summary sends the message without it', async ({ page }) => {
		await openWith(page, texts, { ...full, holdAt: 1 });
		await ask(page, 'new question');
		await expect(page.getByRole('button', { name: 'עצירת הסיכום' })).toBeVisible();
		await page.getByRole('button', { name: 'עצירת הסיכום' }).click();
		await script(page, { holdAt: null });
		await expect(answers(page).last()).toContainText('תשובה לדוגמה');
		await ready(page);
		await expect(note(page)).toHaveCount(0);
		expect(talk((await state(page)).requests.at(-1))).toHaveLength(3);
	});

	test('a summary that failed does not hold the message', async ({ page }) => {
		await openWith(page, texts, { ...full, summary: '' });
		await ask(page, 'new question');
		await expect(toast(page)).toContainText('לא הצלחנו לסכם את השיחה, ולכן ההודעה נשלחה בלי סיכום. המודל לא כתב סיכום.');
		await expect(answers(page).last()).toContainText('תשובה לדוגמה');
		await ready(page);
	});

	test('after an answer that filled the context, so the next message does not wait', async ({ page }) => {
		await openWith(page, [long(2200), long(2200)], { ...full, reply: long(1000), delayMs: 1, chunk: 200, holdAt: 3 });
		await ask(page, 'new question');
		await expect(answers(page).last()).toContainText('word');
		// The reader pressed something while the answer was written, so nothing has the focus.
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await script(page, { delayMs: 1, holdAt: null });
		await expect(note(page)).toBeVisible();
		await ready(page);
		await expect(composer(page)).toBeFocused();
		expect((await state(page)).requests.map(isSummary)).toEqual([false, true]);
	});

	test('not when the user turned it off', async ({ page }) => {
		await open(page, { level: 'developer' });
		await go(page, 'settings/chat');
		await page.getByRole('switch', { name: 'דחיסה אוטומטית' }).click();
		await expect(page.getByRole('textbox', { name: 'מתי לדחוס' })).toBeDisabled();
		await script(page, full);
		await show(page, await store(page, 'ארוכה', texts));
		await ask(page, 'new question');
		await expect(answers(page)).toHaveCount(2);
		await ready(page);
		expect((await state(page)).requests.map(isSummary)).toEqual([false]);
	});

	test('between the rounds of the tools, and the note stands inside the answer', async ({ page }) => {
		await openWithTools(page, 'chat', { results: { computer_status: { text: long(500) } } });
		await script(page, { ...full, nCtx: 9000, turns: [{ calls: [{ name: 'computer_status' }] }, { reply: 'Done.' }] });
		await show(page, await store(page, 'ארוכה', [long(2600), long(2600)]));
		await ask(page, 'look at the computer');
		await expect(answers(page).last()).toContainText('Done.');
		await ready(page);
		await expect(cards(page)).toHaveCount(1);
		const { requests } = await state(page);
		expect(requests.filter(isSummary).length).toBeGreaterThan(0);
		// A call is never separated from its result.
		const last = requests.filter((item) => !isSummary(item)).at(-1)?.body.messages ?? [];
		expect(last.map((message) => message.role).slice(-2)).toEqual(['assistant', 'tool']);
	});
});

test.describe('when it does not fit', () => {
	test('the engine refuses, the conversation is summarized, and the answer comes', async ({ page }) => {
		await openWith(page, ['q1', long(200), 'q2', long(200)], { overflow: 1, summary: 'short summary' });
		await ask(page, 'new question');
		await expect(answers(page)).toHaveCount(3);
		await expect(answers(page).last()).toContainText('תשובה לדוגמה');
		await ready(page);
		await expect(note(page)).toBeVisible();
		const { requests } = await state(page);
		expect(requests.map((item) => (item.refused ? 'refused' : isSummary(item) ? 'summary' : 'answer'))).toEqual(['refused', 'summary', 'answer']);
	});

	test('a second refusal explains it, and offers to compact', async ({ page }) => {
		await openWith(page, [long(200), long(200), long(200), long(200)], { overflow: 2, summary: long(300), chunk: 100 });
		await ask(page, 'new question');
		await expect(dialog(page)).toContainText('השיחה גדולה מהמקום שיש למודל Qwen3 30B A3B');
		await expect(dialog(page).getByRole('button', { name: 'להגדרות המודל' })).toBeVisible();
		await dialog(page).getByRole('button', { name: 'דחיסת השיחה' }).click();
		await expect(dialog(page)).toBeHidden();
		await ready(page);
		expect((await state(page)).requests.filter((item) => item.refused)).toHaveLength(2);
	});

	test('a message that is larger than the context is not sent, and stays to be edited', async ({ page }) => {
		await openWith(page, ['q', 'a'], { nCtx: 2000 });
		await ask(page, long(2500));
		await expect(dialog(page)).toContainText('ההודעה, יחד עם הקבצים שלה, גדולה מהמקום');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(dialog(page)).toBeHidden();
		expect((await state(page)).requests.filter((item) => !isSummary(item))).toHaveLength(0);
		await expect(page.locator('.msg-user').last()).toContainText('word word');
		await answers(page).last().getByRole('button', { name: 'פרטים' }).click();
		await expect(dialog(page)).toBeVisible();
	});

	test('a project that fills the context sends the user to its files', async ({ page }) => {
		await open(page);
		await script(page, { nCtx: 2000 });
		const project = await addProject(page, 'Books', { files: [{ name: 'a.txt', size: 1, text: long(2500) }] });
		await show(page, await store(page, 'בפרויקט', ['q', 'a'], { project }));
		await ask(page, 'question');
		await expect(dialog(page)).toContainText('ההוראות והקבצים של הפרויקט');
		await dialog(page).getByRole('button', { name: 'לקבצים של הפרויקט' }).click();
		await expect(page.locator(`[data-project-view="${project}"]`)).toBeVisible();
	});
});

for (const theme of ['light', 'dark'] as const) {
	test(`no accessibility problems, ${theme}`, async ({ page }) => {
		await openWith(page, [long(500), long(500), 'q', 'a'], { holdAt: 2, summary: '## Goal\n\n- one\n- two' }, { theme });
		await compactNow(page);
		await expect(status(page)).toContainText('מסכם');
		expect(await axe(page)).toEqual([]);
		await script(page, { holdAt: null });
		await note(page).getByRole('button', { name: 'השיחה נדחסה' }).click();
		await expect(toast(page)).toHaveCount(0, { timeout: 8000 });
		expect(await axe(page)).toEqual([]);
		await expect(composer(page)).toBeVisible();
	});
}
