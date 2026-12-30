// Wave UI-11, part 4: one question to two models, in turns or side by side.
import { expect, test, type Page } from '@playwright/test';
import { axe, said } from './helpers';
import { ask, composer, loaded, menuOf, open, row, script, state, toast } from './ui11-helpers';

const FIRST = 'qwen3-30b-a3b';
const SECOND = 'gemma-3-12b';
const view = (page: Page) => page.locator('[data-compare]');
const side = (page: Page, at: 1 | 2) => page.locator(`[data-side="${at}"]`);
const pill = (page: Page, at: 1 | 2) => side(page, at).locator('.pill');
const loadNow = (page: Page, at: 1 | 2 = 2) => side(page, at).locator('[data-load-now]');
const stop = (page: Page) => page.getByRole('button', { name: 'עצירה', exact: true });

async function pair(page: Page, values: Record<string, unknown>): Promise<{ asked: string[][] }> {
	return (await (await page.request.post('/api/test/compare', { data: values })).json()) as { asked: string[][] };
}

async function models(page: Page): Promise<string[]> {
	const { models } = (await (await page.request.get('/api/test/state')).json()) as { models: { data: { id: string; status: { value: string } }[] } };
	return models.data.filter((item) => item.status.value === 'loaded').map((item) => item.id).sort();
}

// The first model waits before its third piece, so a test can look at the column that waits.
async function start(page: Page, options: Parameters<typeof open>[1] = {}, values: Record<string, unknown> = {}): Promise<void> {
	await open(page, options);
	await script(page, { replies: { [FIRST]: 'The first answer.', [SECOND]: 'The second answer.' }, ...values });
	await page.request.post('/api/test/load-time', { data: { ms: 300 } });
	await page.locator('[data-action="compare"]').click();
	await expect(view(page)).toBeVisible();
}

const finish = async (page: Page) => {
	await expect(pill(page, 1)).toHaveText('הושלם');
	await expect(pill(page, 2)).toHaveText('הושלם');
};

test.describe('a new comparison', () => {
	test('opens from the head, the model picker and the palette, and ends', async ({ page }) => {
		await start(page);
		await expect(page.locator('[data-action="compare"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(side(page, 1).getByRole('combobox')).toHaveValue(FIRST);
		await expect(side(page, 2).getByRole('combobox')).toHaveValue(SECOND);
		// The model of one column is not in the list of the other one.
		await expect(side(page, 2).getByRole('combobox').locator('option')).toHaveText(['Gemma 3 12B']);
		await expect(view(page)).toContainText('הם רצים בתורות, אחד אחרי השני, כדי לא לחרוג מ-16GB של זיכרון');
		await expect(side(page, 2)).toContainText('כאן תופיע התשובה של Gemma 3 12B');
		await expect(composer(page)).toBeFocused();
		await expect(composer(page)).toHaveAttribute('placeholder', 'שאלה חדשה לשני המודלים');
		await page.getByRole('button', { name: 'סיום השוואה' }).click();
		await expect(view(page)).toBeHidden();
		await expect(page.locator('[data-action="compare"]')).toHaveAttribute('aria-pressed', 'false');

		await page.locator('.model-chip').click();
		await page.getByRole('button', { name: 'השוואה בין שני מודלים על אותה שאלה' }).click();
		await expect(view(page)).toBeVisible();
		// A new chat leaves the comparison that has no question yet.
		await page.keyboard.press('Control+n');
		await expect(view(page)).toBeHidden();

		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('השוואת מודלים');
		await page.keyboard.press('Enter');
		await expect(view(page)).toBeVisible();
	});

	test('needs two models', async ({ page }) => {
		const library = { models: [{ id: FIRST, display_name: 'Qwen3 30B A3B', path: 'C:/Models/a.gguf', size_bytes: 1e9, favorite: true, available: true, missing: false, draft_only: false, metadata: {} }], revision: 2, catalog_revision: 1 };
		await start(page, { live: { ...loaded, library } });
		await expect(view(page)).toContainText('להשוואה צריך לפחות שני מודלים במחשב.');
		await ask(page, 'hello');
		await expect(toast(page)).toHaveText(/להשוואה צריך לבחור שני מודלים שונים/);
		await expect(composer(page)).toHaveValue('hello');
		expect((await state(page)).conversations).toHaveLength(0);
	});
});

test.describe('in turns', () => {
	test('the second model waits, takes the place of the first one, and both answers are kept', async ({ page }) => {
		await start(page, { level: 'advanced' }, { holds: { [FIRST]: 3 } });
		await ask(page, 'What is a tree?');
		await expect(page.locator('.cmp-prompt')).toHaveText('What is a tree?');
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('ממתין');
		await expect(side(page, 2)).toContainText('Gemma 3 12B יתחיל אחרי ש-Qwen3 30B A3B יסיים');
		await expect(stop(page)).toBeVisible();
		await expect(side(page, 1).getByRole('combobox')).toBeDisabled();
		await script(page, { holds: {} });
		await expect(pill(page, 1)).toHaveText('הושלם');
		await expect(side(page, 2)).toContainText('כדי לפנות לו מקום, Qwen3 30B A3B יוצא מהזיכרון');
		await finish(page);
		await expect(side(page, 1)).toContainText('The first answer.');
		await expect(side(page, 2)).toContainText('The second answer.');
		expect(await models(page)).toEqual([SECOND]);
		await expect(side(page, 1).locator('.engine-card')).toContainText('12.5 טוקנים/שנ׳');
		await expect(side(page, 1).locator('.engine-card')).not.toContainText('טעינה');
		await expect(side(page, 2).locator('.engine-card')).toContainText('שנ׳ טעינה');

		const { requests, conversations } = await state(page);
		expect(requests.map(({ body }) => [body.model, body.messages.at(-1)?.role])).toEqual([[FIRST, 'user'], [SECOND, 'user']]);
		expect(requests.every(({ body }) => !('tools' in body))).toBe(true);
		const conversation = conversations[0]!;
		expect(requests.map((request) => (request as unknown as { conversation: string }).conversation)).toEqual([`${conversation.id}.1`, `${conversation.id}.2`]);
		expect(conversation.messages.map((message) => [message.role, message.model, message.finish])).toEqual([['user', undefined, undefined], ['assistant', FIRST, 'stop'], ['assistant', SECOND, 'stop']]);
		expect(new Set(conversation.messages.slice(1).map((message) => message.parent)).size).toBe(1);
		await expect(row(page, 'What is a tree?').locator('svg.pin')).toBeVisible();
	});

	test('the next question goes to the branch of each model, and starts with the model in memory', async ({ page }) => {
		await start(page);
		await ask(page, 'one');
		await finish(page);
		await ask(page, 'two');
		await expect(pill(page, 1)).not.toHaveText('הושלם');
		await finish(page);
		const { requests } = await state(page);
		expect(requests.map(({ body }) => body.model)).toEqual([FIRST, SECOND, SECOND, FIRST]);
		// Each question carries its time in a last line of its own.
		const sent = (at: number) => requests[at]?.body.messages.filter((message) => message.role !== 'system').map((message) => message.content.split('\n')[0]);
		expect(sent(2)).toEqual(['one', 'The second answer.', 'two']);
		expect(sent(3)).toEqual(['one', 'The first answer.', 'two']);
		await side(page, 1).getByText('שאלות קודמות: 1').click();
		await expect(side(page, 1).locator('.earlier')).toContainText('one');
		// The comparison opens as it was from the list.
		await page.keyboard.press('Control+n');
		await row(page, 'one').getByRole('link').click();
		await finish(page);
		await expect(page.locator('.cmp-prompt')).toHaveText('two');
	});

	test('a model that does not load leaves the other answer as it is, and can try again', async ({ page }) => {
		await start(page);
		await pair(page, { failing: SECOND });
		await ask(page, 'hello');
		await expect(pill(page, 2)).toHaveText('נכשל');
		await expect(side(page, 2).getByRole('alert')).toContainText('Gemma 3 12B לא נטען.');
		await expect(pill(page, 1)).toHaveText('הושלם');
		await expect(side(page, 2).locator('[data-pick]')).toHaveCount(0);
		await side(page, 2).getByRole('button', { name: 'ניסיון חוזר' }).click();
		await finish(page);
		await expect(side(page, 2)).toContainText('The second answer.');
		expect((await state(page)).conversations[0]?.messages).toHaveLength(3);
	});

	test('waits and says so while an agent keeps the only place', async ({ page }) => {
		await start(page);
		await pair(page, { busy: { busy_model: FIRST, name: 'Claude Code', kind: 'agent' } });
		await ask(page, 'hello');
		await expect(pill(page, 1)).toHaveText('הושלם');
		await expect(side(page, 2)).toContainText('Claude Code משתמש עכשיו ב-Qwen3 30B A3B, וההשוואה תמשיך כשיסיים');
		await expect(pill(page, 2)).toHaveText('ממתין');
		await pair(page, { busy: null });
		await finish(page);
	});

	test('a stop ends both, and the one that was not written says so', async ({ page }) => {
		await start(page, {}, { holds: { [FIRST]: 3 } });
		await ask(page, 'hello');
		await expect(side(page, 1)).toContainText('The first');
		await composer(page).press('Escape');
		await expect(pill(page, 1)).toHaveText('נעצר');
		await expect(pill(page, 2)).toHaveText('נעצר');
		await expect(side(page, 2)).toContainText('התשובה נעצרה לפני שנכתבה.');
		await expect(page.getByRole('button', { name: 'הקלטת קול' })).toBeVisible();
		await script(page, { holds: {} });
		await side(page, 2).getByRole('button', { name: 'ניסיון חוזר' }).click();
		await expect(pill(page, 2)).toHaveText('הושלם');
		await expect(pill(page, 1)).toHaveText('נעצר');
	});

	test('after the window closed, the first answer goes on and the second one does not start by itself', async ({ page }) => {
		await start(page, {}, { holds: { [FIRST]: 3 } });
		await ask(page, 'hello');
		await expect(side(page, 1)).toContainText('The first');
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]{32}$/);
		await page.reload();
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('נעצר');
		await script(page, { holds: {} });
		await expect(pill(page, 1)).toHaveText('הושלם');
		await expect(side(page, 1)).toContainText('The first answer.');
		expect((await state(page)).requests).toHaveLength(1);
		expect(await models(page)).toEqual([FIRST]);
	});
});

test.describe('side by side', () => {
	test('both write at the same time after "load now", and stay so for the next question', async ({ page }) => {
		await start(page, {}, { holds: { [FIRST]: 3, [SECOND]: 3 } });
		await ask(page, 'hello');
		await expect(side(page, 2).locator('[data-fit]')).toHaveText('מומלץ: יש מקום לשני המודלים, ויישארו כ-1.5GB פנויים.');
		await expect(loadNow(page)).toHaveClass(/btn-primary/);
		await loadNow(page).click();
		await expect(side(page, 2)).toContainText('טוען את Gemma 3 12B לצד Qwen3 30B A3B.');
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('כותב');
		await expect(view(page)).toContainText('שני המודלים בזיכרון ועונים באותו זמן');
		expect(await models(page)).toEqual([SECOND, FIRST]);
		await script(page, { holds: {} });
		await finish(page);
		await script(page, { holds: { [FIRST]: 3, [SECOND]: 3 } });
		await ask(page, 'again');
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('כותב');
		await script(page, { holds: {} });
		await finish(page);
		// An answer that is written again does not send the other model out of the memory.
		// Both write first: the answers before this question are done too, and look the same.
		await script(page, { holds: { [FIRST]: 3, [SECOND]: 3 } });
		await ask(page, 'and again');
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('כותב');
		await script(page, { holds: { [SECOND]: 3 } });
		await expect(pill(page, 1)).toHaveText('הושלם');
		await composer(page).press('Escape');
		await expect(pill(page, 2)).toHaveText('נעצר');
		await page.request.post('/models/unload', { data: { model: SECOND, stop: true } });
		await expect.poll(() => models(page)).toEqual([FIRST]);
		await script(page, { holds: {} });
		await side(page, 2).getByRole('button', { name: 'ניסיון חוזר' }).click();
		await finish(page);
		expect(await models(page)).toEqual([SECOND, FIRST]);
		await page.getByRole('button', { name: 'סיום השוואה' }).click();
		await expect(view(page)).toBeHidden();
		await expect.poll(() => models(page)).toEqual([FIRST]);
	});

	test('says when the computer may slow down, and when there is no room', async ({ page }) => {
		await start(page, {}, { holds: { [FIRST]: 3 } });
		await pair(page, { fit: 'tight' });
		await ask(page, 'hello');
		await expect(side(page, 2).locator('[data-fit]')).toHaveText('אפשרי, אבל המחשב עלול להאט.');
		await expect(loadNow(page)).toBeEnabled();
		await expect(loadNow(page)).not.toHaveClass(/btn-primary/);
		await pair(page, { fit: 'none' });
		await expect(side(page, 2).locator('[data-fit]')).toHaveText('אין מקום לשני המודלים יחד. חסרים כ-2GB של זיכרון פנוי.', { timeout: 8000 });
		await expect(loadNow(page)).toBeDisabled();
	});

	test('goes back to turns when the memory was not enough, and the first answer is not affected', async ({ page }) => {
		await start(page, {}, { holds: { [FIRST]: 3 } });
		await pair(page, { refuses: 'SE-LOAD-NO-ROOM' });
		await ask(page, 'hello');
		await loadNow(page).click();
		await expect(view(page).locator('.cmp-bar')).toContainText('לא היה מספיק זיכרון לשני המודלים יחד');
		await expect(pill(page, 1)).toHaveText('כותב');
		await expect(pill(page, 2)).toHaveText('ממתין');
		await script(page, { holds: {} });
		await finish(page);
		await expect(side(page, 1)).toContainText('The first answer.');
		expect(await models(page)).toEqual([SECOND]);
	});
});

test.describe('after the answers', () => {
	test('going on with one answer opens a conversation with it and loads its model', async ({ page }) => {
		await start(page);
		await ask(page, 'hello');
		await finish(page);
		const before = page.url();
		await side(page, 1).getByRole('button', { name: 'המשך עם התשובה הזו' }).click();
		await expect(said(page)).toContainText('השיחה ממשיכה עם התשובה של Qwen3 30B A3B.');
		await expect(view(page)).toBeHidden();
		expect(page.url()).not.toBe(before);
		await expect(page.locator('.msg-ai')).toContainText('The first answer.');
		await expect(page.locator('.msg-ai .engine-card')).toContainText('נבחרה בהשוואה מול Gemma 3 12B');
		await expect.poll(() => models(page)).toEqual([FIRST]);
		await ask(page, 'and more');
		await expect(page.locator('.msg-ai')).toHaveCount(2);
		const { conversations } = await state(page);
		expect(conversations).toHaveLength(2);
		const chosen = conversations.find((conversation) => 'forked_from' in conversation)!;
		expect(chosen.model).toBe(FIRST);
		expect((chosen as unknown as { settings: object }).settings).not.toHaveProperty('compare');
		// The comparison is still there, with both answers.
		await page.goto(before);
		await finish(page);
	});

	test('another model in a column writes a new answer to the same question', async ({ page }) => {
		const model = (id: string, name: string) => ({ id, display_name: name, path: `C:/Models/${id}.gguf`, size_bytes: 1e9, favorite: false, available: true, missing: false, draft_only: false, metadata: {} });
		await start(page, { live: { ...loaded, library: { models: [model(FIRST, 'Qwen3 30B A3B'), model(SECOND, 'Gemma 3 12B'), model('lfm3', 'LFM3 1.7B')], revision: 2, catalog_revision: 1 } } }, {});
		await ask(page, 'hello');
		await finish(page);
		await script(page, { replies: { lfm3: 'The third answer.' } });
		await side(page, 2).getByRole('combobox').selectOption('lfm3');
		await expect(side(page, 2)).toContainText('The third answer.');
		await finish(page);
		await expect(side(page, 1)).toContainText('The first answer.');
		expect((await state(page)).conversations[0]?.messages.filter((message) => message.role === 'assistant').map((message) => message.model)).toEqual([FIRST, SECOND, 'lfm3']);
	});

	test('a copy of a comparison is a comparison with both answers, and has no summary', async ({ page }) => {
		await start(page);
		await ask(page, 'hello');
		await finish(page);
		await menuOf(page, 'hello');
		await expect(page.getByRole('menuitem', { name: 'דחיסת השיחה' })).toHaveCount(0);
		await page.getByRole('menuitem', { name: 'שכפול' }).click();
		await toast(page).getByRole('button', { name: 'פתיחה' }).click();
		await finish(page);
		await expect(side(page, 1)).toContainText('The first answer.');
		await expect(side(page, 2)).toContainText('The second answer.');
	});

	test('a picture needs two models that see', async ({ page }) => {
		await start(page);
		const image = { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
		await page.locator('.composer-wrap input[type="file"]').first().setInputFiles([image]);
		await expect(toast(page)).toContainText('p.png');
		await expect(page.locator('.composer-wrap .attach')).toHaveCount(0);
	});
});

test('is accessible, also in a narrow window', async ({ page }) => {
	await start(page, { level: 'advanced' }, { holds: { [FIRST]: 3 } });
	await ask(page, 'hello');
	await expect(side(page, 2).locator('[data-fit]')).toHaveAttribute('data-fit', 'fits');
	expect(await axe(page)).toEqual([]);
	await script(page, { holds: {} });
	await finish(page);
	expect(await axe(page)).toEqual([]);
	await page.setViewportSize({ width: 640, height: 720 });
	const [one, two] = [await side(page, 1).boundingBox(), await side(page, 2).boundingBox()];
	expect(two!.y).toBeGreaterThan(one!.y + one!.height - 1);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('in English it reads from left to right', async ({ page }) => {
	await start(page, { locale: 'en' });
	await ask(page, 'hello');
	await expect(pill(page, 1)).toHaveText('Done');
	await expect(pill(page, 2)).toHaveText('Done');
	const [one, two] = [await side(page, 1).boundingBox(), await side(page, 2).boundingBox()];
	expect(two!.x).toBeGreaterThan(one!.x);
	await expect(view(page)).toContainText('They run in turns, one after the other, to stay within 16GB of memory.');
	expect(await axe(page)).toEqual([]);
});
