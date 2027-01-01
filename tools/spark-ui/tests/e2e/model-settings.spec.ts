// The fixes of 1 January 2027, wave 2: the settings of a model say the truth. One thinking depth for the message box and the page of
// the model, a thumb that stays where it was put, and a sign on the settings that wait for a load before they are changed.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, moreSettings, openApp, pushLive, type OpenOptions } from './helpers';
import { composer, loaded, send } from './tools-helpers';

const ID = 'qwen3-30b-a3b';
const names = { he: 'עומק חשיבה כברירת מחדל', en: 'Default reasoning depth' };
const t = { depth: names.he, method: 'האצת הכתיבה', draft: 'מודל טיוטה (Draft model)', repeats: 'לפי חזרות בטקסט (N-gram)', browse: 'בחירת קובץ...', reload: 'שינוי כאן ייכנס לתוקף אחרי טעינה מחדש של המודל' };

const profileOf = async (page: Page, model = ID) => (await page.request.get(`/api/model-profile?model=${model}`)).json();
async function save(page: Page, profile: Record<string, unknown>, model = ID) {
	const { revision } = await profileOf(page, model);
	expect((await page.request.post('/api/model-profile', { data: { model, profile, revision } })).ok()).toBe(true);
}
const caps = (page: Page, value: Record<string, unknown>) => page.request.post('/api/test/chat', { data: { caps: value } });
const slider = (page: Page, name: string = t.depth) => page.getByRole('slider', { name, exact: true });
const level = (page: Page, name: string = t.depth) => page.locator('.level').filter({ has: slider(page, name) });
const row = (page: Page, title: string) => page.locator('.srow').filter({ has: page.locator('.srow-title', { hasText: title }) });
const sign = (of: Locator) => of.locator('.srow-reload');

// Where the thumb is, from 0 at the lowest level to 1 at the highest.
async function place(of: Locator, rtl = true): Promise<number> {
	const [track, thumb] = [(await of.locator('.slide').boundingBox())!, (await of.locator('.thumb').boundingBox())!];
	const part = (thumb.x + thumb.width / 2 - track.x - 16) / (track.width - 32);
	return rtl ? 1 - part : part;
}

async function load(page: Page) {
	await page.request.post('/models/load', { data: { model: ID } });
	await expect.poll(async () => (await profileOf(page)).applied_profile !== null).toBe(true);
	await expect(page.locator('.side .pill-live, .side .live-dot').first()).toBeVisible();
}

const openModel = async (page: Page, options: OpenOptions = {}, model = ID, profile?: Record<string, unknown>) => {
	await openApp(page, 'models', { level: 'developer', ...options });
	if (profile) await save(page, profile, model);
	await go(page, `models/${model}`);
	await expect(page.locator('.srow').first()).toBeVisible();
};

test.describe('the thinking depth on the page of the model', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`the thumb goes from level to level, and the words are as the words of every setting, ${locale}`, async ({ page }) => {
			await openModel(page, { locale }, ID, { reasoning: 'high' });
			await moreSettings(page);
			const name = names[locale];
			const rtl = locale === 'he';
			const it = level(page, name);
			await expect(it).toHaveAttribute('data-level', 'high');
			const box = (await it.locator('.slide').boundingBox())!;
			const across = (part: number) => box.x + 16 + (rtl ? 1 - part : part) * (box.width - 32);
			await page.mouse.move(across(0.75), box.y + box.height / 2);
			await page.mouse.down();
			for (const [pointer, stands, value] of [[0.6, 0.5, 'medium'], [0.33, 0.25, 'low'], [0.17, 0.25, 'low'], [0.08, 0, 'off'], [0.43, 0.5, 'medium']] as const) {
				await page.mouse.move(across(pointer), box.y + box.height / 2, { steps: 4 });
				await expect(it).toHaveAttribute('data-level', value);
				await expect.poll(async () => Math.abs((await place(it, rtl)) - stands)).toBeLessThan(0.01);
			}
			expect((await profileOf(page)).profile.reasoning).toBe('high');
			await page.mouse.up();
			await expect.poll(async () => (await profileOf(page)).profile.reasoning).toBe('medium');
			expect(Math.abs((await place(it, rtl)) - 0.5)).toBeLessThan(0.01);

			const line = it.locator('.line');
			await expect(line).toHaveText(locale === 'he' ? /^בינוני\s*עד 2,048 טוקנים$/ : /^Medium\s*up to 2,048 tokens$/i);
			// No title in the color of the brand over the track, as over the message box: the size and the color of a line of a setting.
			const look = (of: Locator) => of.evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).fontSize]);
			expect(await look(line.locator('span'))).toEqual(await look(page.locator('.srow-desc:not(:empty)').first()));
			expect(await look(line.locator('b'))).toEqual([(await look(row(page, name).locator('.srow-title > span').first()))[0], '13px']);
		});
	}

	test('the thumb stays where it was put while the save is on its way', async ({ page }) => {
		await openModel(page, {}, ID, { reasoning: 'high' });
		await page.route('**/api/model-profile', async (route) => {
			if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 500));
			await route.continue();
		});
		const it = level(page);
		await expect(it).toHaveAttribute('data-level', 'high');
		const box = (await it.locator('.slide').boundingBox())!;
		await page.mouse.move(box.x + 16 + 0.25 * (box.width - 32), box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + 16 + 0.75 * (box.width - 32), box.y + box.height / 2, { steps: 5 });
		await expect(it).toHaveAttribute('data-level', 'low');
		await expect.poll(async () => Math.abs((await place(it)) - 0.25)).toBeLessThan(0.01);
		// Every frame from the moment it is let go, until after the answer.
		await it.evaluate((element) => {
			const seen: [string, number][] = ((window as unknown as { seen: unknown }).seen = []);
			const look = () => {
				const [track, thumb] = [element.querySelector('.slide')!.getBoundingClientRect(), element.querySelector('.thumb')!.getBoundingClientRect()];
				seen.push([element.getAttribute('data-level')!, 1 - (thumb.x + thumb.width / 2 - track.x - 16) / (track.width - 32)]);
				requestAnimationFrame(look);
			};
			look();
		});
		await page.mouse.up();
		await expect(row(page, t.depth).locator('.saved.on')).toHaveText('נשמר');
		await page.waitForTimeout(200);
		const seen = await page.evaluate(() => (window as unknown as { seen: [string, number][] }).seen);
		expect(new Set(seen.map(([name]) => name))).toEqual(new Set(['low']));
		expect(Math.max(...seen.map(([, at]) => Math.abs(at - 0.25)))).toBeLessThan(0.02);
		expect((await profileOf(page)).profile.reasoning).toBe('low');
	});

	test('a depth that was not saved goes back, and the row says so', async ({ page }) => {
		await openModel(page, {}, ID, { reasoning: 'high' });
		await page.route('**/api/model-profile', async (route) => {
			if (route.request().method() !== 'POST') return route.continue();
			await new Promise((done) => setTimeout(done, 500));
			await route.fulfill({ status: 500, json: { error: 'The disk is full.' } });
		});
		await slider(page).press('Home');
		await page.waitForTimeout(100);
		expect(await level(page).getAttribute('data-level')).toBe('off');
		const lost = row(page, t.depth).getByRole('button', { name: 'לא נשמר' });
		await expect(lost).toBeVisible();
		await expect(lost).toHaveAttribute('data-tip', /\S/);
		await expect(level(page)).toHaveAttribute('data-level', 'high');
		await expect.poll(async () => Math.abs((await place(level(page))) - 0.75)).toBeLessThan(0.01);
		expect((await profileOf(page)).profile.reasoning).toBe('high');
	});

	// The conversation keeps its settings in the window and saves them again with its next message, so the depth works all the same.
	test('over the message box a depth that was not saved gives a message, and is the one that is sent', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await send(page, 'שאלה');
		await expect(page.locator('.msg-ai')).toContainText('שלום!');
		await page.route('**/api/conversations/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 500, json: { error: 'The disk is full.' } })));
		await page.locator('.composer-row .chip').click();
		const over = page.locator('.menu .level');
		await expect(over).toHaveAttribute('data-level', 'high');
		await page.locator('.menu').getByRole('slider').press('Home');
		await expect(page.locator('.toast.error:not([inert])')).toBeVisible();
		await expect(over).toHaveAttribute('data-level', 'off');
		await page.keyboard.press('Escape');
		await expect(page.locator('.composer-row .chip')).toHaveAccessibleName('חשיבה: כבוי');
		const asked = page.waitForRequest((request) => request.url().endsWith('/v1/chat/completions') && request.postDataJSON().stream === true);
		await send(page, 'עוד שאלה');
		expect((await asked).postDataJSON().chat_template_kwargs).toMatchObject({ enable_thinking: false });
	});
});

test.describe('one default for the message box and for the page of the model', () => {
	// What is saved for the model, what its file says, and what both sliders and the request must have.
	const cases: { name: string; caps?: Record<string, unknown>; profile?: Record<string, unknown>; says: RegExp; sends: Record<string, unknown> }[] = [
		{ name: 'nothing was chosen: ours', says: /^גבוה, עד 8,192 טוקנים$/, sends: { thinking_budget_tokens: 8192, chat_template_kwargs: { enable_thinking: true } } },
		{ name: 'the depth of the model', profile: { reasoning: 'low' }, says: /^נמוך, עד 512 טוקנים$/, sends: { thinking_budget_tokens: 512 } },
		{ name: 'a budget of the model', profile: { reasoning: 'low', chat_reasoning: { tokens: { low: 700 } } }, says: /^נמוך, עד 700 טוקנים$/, sends: { thinking_budget_tokens: 700 } },
		{ name: 'off', profile: { reasoning: 'off' }, says: /^כבוי, /, sends: { chat_template_kwargs: { enable_thinking: false } } },
		{
			name: 'the default of the file', caps: { supports_thinking: true, reasoning_effort_levels: ['low', 'medium', 'high'], reasoning_effort_default: 'medium' },
			says: /^בינוני, /, sends: { reasoning_effort: 'medium' }
		},
		{
			name: 'a file that does not think by itself', caps: { supports_thinking: true, supports_thinking_toggle: true, reasoning_effort_levels: ['low', 'high'], reasoning_effort_default: 'none' },
			says: /^כבוי, /, sends: { chat_template_kwargs: { enable_thinking: false } }
		}
	];
	for (const one of cases) {
		test(one.name, async ({ page }) => {
			await openApp(page, 'models', { live: loaded });
			if (one.caps) await caps(page, one.caps);
			if (one.profile) await save(page, one.profile);
			await go(page, `models/${ID}`);
			await expect(slider(page)).toHaveAttribute('aria-valuetext', one.says);
			const shown = await slider(page).getAttribute('aria-valuetext');
			const at = await place(level(page));

			await go(page, 'chat');
			await page.locator('.composer-row .chip').click();
			const over = page.locator('.menu').getByRole('slider');
			await expect(over).toHaveAttribute('aria-valuetext', shown!);
			await expect.poll(async () => Math.abs((await place(page.locator('.menu .level'))) - at)).toBeLessThan(0.02);
			// Nobody chose here, so there is nothing to take back.
			await expect(page.locator('.menu .level .reset')).toHaveCount(0);
			await page.keyboard.press('Escape');
			await expect(composer(page)).toBeFocused();
			const asked = page.waitForRequest((request) => request.url().endsWith('/v1/chat/completions') && request.postDataJSON().stream === true);
			await send(page, 'שאלה');
			expect((await asked).postDataJSON()).toMatchObject(one.sends);
		});
	}
});

test.describe('what waits for a load', () => {
	// The rows of a model with experts, by what a change needs while the model runs.
	const waits = ['אורך הקשר', 'דחיסת זיכרון ההקשר', 'שכבות בכרטיס המסך', 'מעבדים לחישוב', 'תבנית השיחה', 'האצת הכתיבה', 'אופן ההרצה'];
	const atOnce = ['עומק חשיבה כברירת מחדל', 'תאריך סף הידע', 'השעה והנחיות קצרות בשיחה', 'תקציב חשיבה למודל הזה, בטוקנים', 'תקציב חשיבה למודל הזה, בשניות', 'שימוש חוזר בקטעים שמורים', 'הגדרות הניחוש', 'ניחוש לפי חזרות'];

	test('only those rows have the sign, before a change, and nothing moves when it comes', async ({ page }) => {
		await openModel(page);
		await moreSettings(page);
		const titles = () => page.locator('.srow').evaluateAll((rows) => rows.map((element) => element.querySelector('.srow-title > span')!.textContent!.trim()));
		const places = () => page.locator('.srow-title, .srow-ctrl > :last-child').evaluateAll((parts) => parts.map((part) => { const box = part.getBoundingClientRect(); return [Math.round(box.x), Math.round(box.width), Math.round(box.height)]; }));
		await expect(page.locator('.srow-reload.on')).toHaveCount(0);
		const before = await places();
		await load(page);
		await expect(sign(row(page, 'אורך הקשר'))).toBeVisible();
		for (const title of waits) await expect(sign(row(page, title)), title).toBeVisible();
		for (const title of atOnce) await expect(row(page, title).locator('.srow-reload.on'), title).toHaveCount(0);
		expect(await titles()).toEqual(expect.arrayContaining([expect.stringContaining('אורך הקשר')]));
		expect(await places()).toEqual(before);
		await expect(row(page, 'אורך הקשר').getByRole('img', { name: t.reload })).toHaveCount(1);
		expect(await axe(page)).toEqual([]);
		// The explanation is a tip, as of "?": it opens over the page and moves nothing.
		await sign(row(page, 'אורך הקשר')).hover();
		await expect(page.locator('[role="tooltip"]:visible, .tip:visible').filter({ hasText: t.reload }).first()).toBeVisible();
		expect(await places()).toEqual(before);
	});

	test('what goes with every request changes without a load, and what the engine gets at a load offers one', async ({ page }) => {
		await openModel(page);
		await moreSettings(page);
		await load(page);
		const banner = page.locator('.banner');
		await slider(page).press('Home');
		await expect.poll(async () => (await profileOf(page)).profile.reasoning).toBe('off');
		const limit = row(page, 'תקציב חשיבה למודל הזה, בטוקנים').getByRole('textbox').first();
		await limit.fill('700');
		await limit.press('Enter');
		await expect.poll(async () => (await profileOf(page)).profile.chat_reasoning?.tokens?.low).toBe(700);
		const reuse = row(page, 'שימוש חוזר בקטעים שמורים').getByRole('textbox');
		await reuse.fill('64');
		await reuse.press('Enter');
		// A number of a method that is off.
		const most = row(page, 'הגדרות הניחוש').getByRole('textbox').first();
		await most.fill('7');
		await most.press('Enter');
		await expect.poll(async () => (await profileOf(page)).profile.mtp_draft_tokens).toBe(7);
		expect((await profileOf(page)).profile.cache_reuse).toBe(64);
		await expect(banner).toHaveCount(0);

		// "Give up the change" brings back only what waits for the load.
		await row(page, 'בקשות במקביל').scrollIntoViewIfNeeded();
		await row(page, 'דחיסת זיכרון ההקשר').getByRole('combobox').first().selectOption('q8_0');
		await expect(banner).toBeVisible();
		await banner.getByRole('button', { name: 'ביטול השינויים' }).click();
		await expect(banner).toHaveCount(0);
		expect((await profileOf(page)).profile).toMatchObject({ cache_type_k: 'f16', reasoning: 'off', chat_reasoning: { tokens: { low: 700 } }, cache_reuse: 64, mtp_draft_tokens: 7 });
	});
});

test.describe('faster writing', () => {
	test('a draft model is always offered, and works from the moment that it has a file', async ({ page }) => {
		await openModel(page, { level: 'basic' }, 'gemma-3-12b');
		await moreSettings(page);
		const menu = page.getByRole('combobox', { name: t.method });
		// The choice stands beside its title.
		const [title, field] = [(await row(page, t.method).locator('.srow-text').boundingBox())!, (await menu.boundingBox())!];
		expect(Math.abs(title.y + title.height / 2 - field.y - field.height / 2)).toBeLessThan(2);
		await expect(row(page, 'קובץ הטיוטה')).toHaveCount(0);

		await menu.selectOption({ label: t.draft });
		const file = row(page, 'קובץ הטיוטה');
		await expect(file).toContainText('אין בספרייה מודל קטן שמתאים למודל הזה.');
		await expect(file.getByRole('combobox')).toHaveCount(0);
		await expect(row(page, t.method).locator('.saved.on')).toHaveCount(0);
		expect((await profileOf(page, 'gemma-3-12b')).profile.speculative_types).toBe('');
		await page.request.post('/api/test/browse', { data: { cancelled: false, path: 'D:/Drafts/gemma-tiny.gguf' } });
		await file.getByRole('button', { name: t.browse }).click();
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).profile).toMatchObject({ speculative_types: 'draft-simple', mtp_model: 'D:/Drafts/gemma-tiny.gguf' });
		await expect(file.getByRole('combobox')).toContainText('gemma-tiny.gguf');
		expect(await axe(page)).toEqual([]);

		await menu.selectOption({ label: 'כבוי' });
		await expect(file).toHaveCount(0);

		// MTP inside the model works from no other file, so it has no row for one.
		const library = await (await page.request.get('/api/library')).json();
		const models = library.models.map((model: { id: string; metadata: object }) => (model.id === 'gemma-3-12b' ? { ...model, metadata: { ...model.metadata, supports_mtp: true } } : model));
		await pushLive(page, { library: { ...library, models } });
		await page.reload();
		await moreSettings(page);
		await menu.selectOption({ label: 'MTP (מובנה במודל)' });
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).profile.mtp_enabled).toBe(true);
		await page.waitForTimeout(300);
		await expect(page.getByText('מקור ה-MTP')).toHaveCount(0);
		await expect(page.getByRole('button', { name: t.browse })).toHaveCount(0);
	});

	test('the repeats in the text are one choice, and the numbers of its saved kind stay', async ({ page }) => {
		await openApp(page, 'models', { level: 'developer' });
		await save(page, { speculative_types: 'ngram-mod' });
		await go(page, `models/${ID}`);
		await moreSettings(page);
		const menu = page.getByRole('combobox', { name: t.method });
		await expect(menu.locator('option', { hasText: 'gram' })).toHaveText([t.repeats]);
		await expect(menu).toHaveValue('ngram');
		await expect(row(page, 'ניחוש לפי חזרות').locator('.mf')).toHaveCount(3);
		await expect(page.getByRole('button', { name: t.browse })).toHaveCount(0);
		await expect(page.getByText(/שילוב/)).toHaveCount(0);
		expect((await profileOf(page)).profile.speculative_types).toBe('ngram-mod');
	});
});

test.describe('the controls beside their titles', () => {
	const titles = ['דחיסת זיכרון ההקשר', t.depth, 'תבנית השיחה', t.method];

	test('stand beside the title in a wide window, and whole under it in a narrow one', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await openModel(page);
		await moreSettings(page);
		const parts = async (title: string) => {
			const it = row(page, title);
			return { all: (await it.boundingBox())!, text: (await it.locator('.srow-text').boundingBox())!, control: (await it.locator('.srow-ctrl').boundingBox())! };
		};
		for (const title of titles) {
			const { text, control } = await parts(title);
			// On one line, and on its two sides.
			expect(Math.abs(text.y + text.height / 2 - control.y - control.height / 2), title).toBeLessThan(2);
			expect(control.x + control.width, title).toBeLessThanOrEqual(text.x);
		}
		await page.setViewportSize({ width: 600, height: 800 });
		for (const title of titles) {
			const { all, text, control } = await parts(title);
			expect(control.y, title).toBeGreaterThanOrEqual(text.y + text.height - 1);
			expect(control.x, title).toBeGreaterThanOrEqual(all.x);
			expect(control.x + control.width, title).toBeLessThanOrEqual(all.x + all.width);
			expect(await row(page, title).evaluate((element) => element.scrollWidth - element.clientWidth), title).toBeLessThanOrEqual(0);
		}
	});

	test('the template opens under the whole row, and the control does not move', async ({ page }) => {
		await openModel(page);
		await moreSettings(page);
		const it = row(page, 'תבנית השיחה');
		await it.scrollIntoViewIfNeeded();
		const menu = it.getByRole('combobox');
		const from = async () => {
			const [top, icon, title, field] = [(await it.boundingBox())!.y, (await it.locator('.srow-icon').boundingBox())!.y, (await it.locator('.srow-title').boundingBox())!.y, (await menu.boundingBox())!.y];
			return [icon, title, field].map((y) => Math.round((y - top) * 2) / 2);
		};
		const before = await from();
		await it.getByRole('button', { name: 'הצגה' }).click();
		await expect(page.locator('#template-preview')).toContainText('im_start');
		expect(await from()).toEqual(before);
		await page.waitForTimeout(400);
		expect(await from()).toEqual(before);
		const [preview, control] = [(await page.locator('#template-preview').boundingBox())!, (await menu.boundingBox())!];
		expect(preview.y).toBeGreaterThan(control.y + control.height);
		expect(preview.width).toBeGreaterThan(control.width * 2);
	});

	test('an empty budget shows the general one that is used', async ({ page }) => {
		await openModel(page);
		const { values, revision } = await (await page.request.get('/api/ui-preferences')).json();
		await page.request.post('/api/ui-preferences', { data: { revision, values: { chat: { ...values.chat, reasoningLow: 300 } } } });
		await moreSettings(page);
		const tokens = row(page, 'תקציב חשיבה למודל הזה, בטוקנים').getByRole('textbox');
		await expect(tokens).toHaveCount(4);
		for (const [at, text] of ['300', '2,048', '8,192', 'בלי הגבלה'].entries()) {
			await expect(tokens.nth(at)).toHaveValue('');
			await expect(tokens.nth(at)).toHaveAttribute('placeholder', text);
		}
		await expect(row(page, 'תקציב חשיבה למודל הזה, בשניות').getByRole('textbox').nth(1)).toHaveAttribute('placeholder', '300');
	});
});

test('the cache of the table shows only for a model that reads its table from the drive', async ({ page }) => {
	await openModel(page);
	await moreSettings(page);
	await expect(row(page, 'אופן ההרצה')).toBeVisible();
	await expect(page.getByText('מטמון PLE')).toHaveCount(0);
	const library = await (await page.request.get('/api/library')).json();
	const models = library.models.map((model: { id: string; metadata: object }) => (model.id === ID ? { ...model, metadata: { ...model.metadata, streamed_bytes: 3 * 1024 ** 3 } } : model));
	await pushLive(page, { library: { ...library, models } });
	await expect(row(page, 'מטמון PLE')).toHaveCount(1);
	await expect(row(page, 'מטמון PLE').locator('.ask')).toHaveAttribute('data-tip', /שומר בזיכרון רק את השורות האחרונות/);
});
