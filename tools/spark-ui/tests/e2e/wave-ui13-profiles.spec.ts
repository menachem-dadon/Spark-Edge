// Wave UI-13, parts 3 and 4: the sampling profiles in the panel of a conversation and on the page of a model, and the models that
// the program loads by itself.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, moreSettings, openApp, type Level } from './helpers';
import { ask as send, loaded, state, store, toast } from './ui11-helpers';

const GB = 1024 ** 3;
const maker = { temperature: 0.6, top_k: 20, top_p: 0.95, min_p: 0 };
const moe = { id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * GB, favorite: true, available: true, missing: false, draft_only: false, metadata: { architecture: 'qwen3moe', expert_count: 128, expert_used_count: 8, sampling: maker }, sampling: { source: 'file', repo: null, values: maker } };
const gemma = { id: 'gemma-3-12b', display_name: 'Gemma 3 12B', path: 'C:/Models/gemma-3-12b-it-Q4_K_M.gguf', size_bytes: 7.3 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'gemma3' } };
const embedding = { id: 'embed-small', display_name: 'Embed Small', path: 'C:/Models/embed-small-Q8_0.gguf', size_bytes: 0.3 * GB, favorite: false, available: true, missing: false, draft_only: false, purpose: 'embedding', metadata: { architecture: 'bert' } };
const library = { models: [moe, gemma, embedding], revision: 1, catalog_revision: 1 };

const panel = (page: Page) => page.locator('.inspector');
const bar = (page: Page) => page.locator('[data-profile-bar]');
// What was not saved, and the name of a profile, are in a bar that floats at the bottom (wave UI-19).
const floats = (page: Page) => page.locator('.float-bar');
const setting = (page: Page, term: string) => page.locator(`[data-setting="${term}"]`);
const box = (page: Page, term: string) => setting(page, term).getByRole('textbox');
const pick = async (page: Page, id: string) => {
	await bar(page).locator('.pick').click();
	// A list that still leaves shows the same row for a moment, and answers nothing (wave UI-16).
	await page.getByRole('button').and(page.locator(`[data-profile="${id}"]`)).click();
};
const profiles = async (page: Page) => (await (await page.request.get('/api/sampling-profiles')).json()) as { profiles: { id: string; name: string; values: object; revision: number }[]; models: Record<string, { own: boolean; name: string | null; values: object }> };

// Sends a question, and waits for the whole answer and for the address of the conversation.
async function ask(page: Page, text: string): Promise<void> {
	await send(page, text);
	await expect(page.locator('.msg-ai .engine-card')).toBeVisible();
	await expect(page).toHaveURL(/#\/chat\/[0-9a-f]{32}$/);
}

async function set(page: Page, term: string, value: string): Promise<void> {
	await box(page, term).fill(value);
	await box(page, term).press('Enter');
}

async function openChat(page: Page, level: Level = 'advanced', live: Record<string, unknown> = {}): Promise<void> {
	await openApp(page, 'chat', { level, live: { ...loaded, library, ...live } });
	if (await page.locator('.chat.insp-closed').count()) await page.locator('[data-toggle="inspector"]').click();
}

test.describe('the profile of the model', () => {
	test('has the values of the maker, and they go with every request', async ({ page }) => {
		await openChat(page);
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'model');
		await expect(bar(page).locator('.title')).toHaveText('Qwen3 30B A3B');
		await expect(bar(page)).toContainText('הערכים של היוצר, מקובץ המודל');
		await expect(box(page, 'Temperature')).toHaveValue('0.6');
		await expect(setting(page, 'Temperature')).toContainText('מקובץ המודל');
		await expect(setting(page, 'Repeat penalty')).toContainText('ברירת מחדל');
		await ask(page, 'hello');
		expect((await state(page)).requests.at(-1)?.body).toMatchObject(maker);
		expect(await axe(page)).toEqual([]);
	});

	test('a change stays in the conversation until it is saved, and then every conversation of the model has it', async ({ page }) => {
		await openChat(page);
		const other = await store(page, 'other', ['q', 'a']);
		await ask(page, 'hello');
		await set(page, 'Temperature', '0.9');
		await expect(floats(page).locator('.unsaved')).toContainText('שינוי אחד לא נשמר');
		await expect(setting(page, 'Temperature').getByRole('button', { name: 'החזרת טמפרטורה ל-0.6' })).toBeVisible();
		await page.reload();
		await expect(box(page, 'Temperature')).toHaveValue('0.9');
		await floats(page).getByRole('button', { name: 'שמירה' }).click();
		await expect(floats(page).locator('.unsaved')).toHaveCount(0);
		await expect(bar(page)).toContainText('הערכים של היוצר, עם שינויים שלך');
		await expect(setting(page, 'Temperature')).toContainText('מהפרופיל');
		expect((await profiles(page)).models).toEqual({ [moe.id]: { own: false, name: null, values: { temperature: 0.9 }, revision: 1 } });
		await go(page, `chat/${other}`);
		await expect(box(page, 'Temperature')).toHaveValue('0.9');
		// The values of the maker come back from the menu, and this can be undone.
		await bar(page).getByRole('button', { name: /^פעולות על הפרופיל/ }).click();
		await expect(page.getByRole('menuitem')).toHaveText(['שחזור הערכים של היוצר']);
		await page.getByRole('menuitem').click();
		await expect(box(page, 'Temperature')).toHaveValue('0.6');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(box(page, 'Temperature')).toHaveValue('0.9');
	});

	test('its page edits it, and an open conversation follows at once', async ({ page, context }) => {
		await openChat(page);
		await set(page, 'Top K', '7');
		const other = await context.newPage();
		await other.goto(`/#/models/${moe.id}`);
		await moreSettings(other);
		const part = other.locator('[data-model-sampling]');
		await expect(part).toContainText('הערכים של היוצר, מקובץ המודל');
		await part.locator('[data-setting="Temperature"]').getByRole('textbox').fill('0.35');
		await part.locator('[data-setting="Temperature"]').getByRole('textbox').press('Enter');
		await expect(box(page, 'Temperature')).toHaveValue('0.6');
		await floats(other).getByRole('button', { name: 'שמירה' }).click();
		await expect(floats(other).locator('.unsaved')).toHaveCount(0);
		await expect(box(page, 'Temperature')).toHaveValue('0.35');
		await expect(box(page, 'Top K')).toHaveValue('7');
		// From the top, where the head that stays covers no part of a row.
		await other.locator('.page-scroll').evaluate((area) => (area.scrollTop = 0));
		expect(await axe(other)).toEqual([]);
		await other.close();
	});
});

test.describe('without a profile', () => {
	const gemmaLoaded = { models: { data: [{ id: moe.id, status: { value: 'unloaded' } }, { id: gemma.id, status: { value: 'loaded' } }], stale: false } };

	test('a model without values starts there, and its changes become a profile for it', async ({ page }) => {
		await openChat(page, 'advanced', gemmaLoaded);
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'none');
		await expect(bar(page).locator('.title')).toHaveText('ללא פרופיל');
		await expect(box(page, 'Temperature')).toHaveValue('0.8');
		await set(page, 'Temperature', '0.2');
		await expect(floats(page).getByRole('button', { name: 'שמירה', exact: true })).toHaveCount(0);
		await floats(page).getByRole('button', { name: 'שמור כפרופיל' }).click();
		await expect(floats(page).getByRole('textbox', { name: 'שם הפרופיל' })).toBeFocused();
		await expect(floats(page).getByRole('checkbox')).toBeChecked();
		expect(await axe(page)).toEqual([]);
		await page.keyboard.type('Exact');
		await page.keyboard.press('Enter');
		await expect(bar(page).locator('.title')).toHaveText('Exact');
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'model');
		expect((await profiles(page)).models[gemma.id]).toMatchObject({ own: true, name: 'Exact', values: { temperature: 0.2 } });
		// Deleting it brings back the state without a profile, and an undo brings the profile back.
		await bar(page).getByRole('button', { name: /^פעולות על הפרופיל/ }).click();
		await page.getByRole('menuitem', { name: 'מחיקת הפרופיל' }).click();
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'none');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(bar(page).locator('.title')).toHaveText('Exact');
	});

	test('it can be chosen for a model that has values, and then the engine gets its own defaults', async ({ page }) => {
		await openChat(page);
		await pick(page, 'none');
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'none');
		await expect(box(page, 'Top K')).toHaveValue('40');
		await ask(page, 'hello');
		expect((await state(page)).requests.at(-1)?.body).toMatchObject({ temperature: 0.8, top_k: 40, top_p: 0.95, min_p: 0.05 });
		await page.reload();
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'none');
		await pick(page, 'model');
		await expect(box(page, 'Top K')).toHaveValue('20');
	});
});

test.describe('a profile of the user', () => {
	test('is made from the defaults of the engine, and stays when the model changes', async ({ page }) => {
		await openChat(page);
		await bar(page).locator('.pick').click();
		await page.getByRole('button', { name: 'פרופיל חדש' }).click();
		await floats(page).getByRole('textbox', { name: 'שם הפרופיל' }).fill('Stories');
		await floats(page).getByRole('button', { name: 'יצירה' }).click();
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'own');
		await expect(box(page, 'Temperature')).toHaveValue('0.8');
		await set(page, 'Temperature', '1.3');
		await floats(page).getByRole('button', { name: 'שמירה' }).click();
		await expect(floats(page).locator('.unsaved')).toHaveCount(0);
		expect((await profiles(page)).profiles).toMatchObject([{ name: 'Stories', values: { temperature: 1.3 } }]);
		await page.request.post('/api/test/live', { data: { models: { data: [{ id: moe.id, status: { value: 'unloaded' } }, { id: gemma.id, status: { value: 'loaded' } }], stale: false } } });
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma');
		await expect(bar(page).locator('.title')).toHaveText('Stories');
		await expect(box(page, 'Temperature')).toHaveValue('1.3');
	});

	test('a name that is taken says so, Esc closes only the form, and the focus returns', async ({ page }) => {
		await page.setViewportSize({ width: 1100, height: 800 });
		await openChat(page);
		await page.request.post('/api/sampling-profiles', { data: { name: 'Stories', values: {} } });
		await bar(page).locator('.pick').click();
		await page.getByRole('button', { name: 'פרופיל חדש' }).click();
		const name = floats(page).getByRole('textbox', { name: 'שם הפרופיל' });
		await expect(name).toBeFocused();
		await name.fill('stories');
		await name.press('Enter');
		await expect(floats(page).getByRole('alert')).toHaveText('כבר יש פרופיל בשם הזה.');
		await expect(name).toHaveAttribute('aria-invalid', 'true');
		await name.press('Escape');
		await expect(name).toHaveCount(0);
		await expect(page.locator('.chat')).not.toHaveClass(/insp-closed/);
		await expect(bar(page).locator('.pick')).toBeFocused();
	});

	test('another choice drops what was not saved, with an undo, and a deleted one gives the model back', async ({ page }) => {
		await openChat(page);
		const made = (await (await page.request.post('/api/sampling-profiles', { data: { name: 'Stories', values: { temperature: 1.3 } } })).json()) as { id: string };
		await set(page, 'Temperature', '0.1');
		await pick(page, made.id);
		await expect(box(page, 'Temperature')).toHaveValue('1.3');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(box(page, 'Temperature')).toHaveValue('0.1');
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'model');
		await pick(page, made.id);
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'own');
		await bar(page).getByRole('button', { name: /^פעולות על הפרופיל/ }).click();
		await expect(page.getByRole('menuitem')).toHaveText(['שינוי שם', 'מחיקת הפרופיל']);
		await page.getByRole('menuitem', { name: 'מחיקת הפרופיל' }).click();
		await expect(bar(page)).toHaveAttribute('data-profile-bar', 'model');
		await toast(page).filter({ hasText: 'נמחק' }).getByRole('button', { name: 'ביטול' }).click();
		await expect(bar(page).locator('.title')).toHaveText('Stories');
	});
});

test('the values that were for every model become a profile, once', async ({ page }) => {
	await openApp(page, 'models', { live: { ...loaded, library } });
	await page.request.post('/api/ui-preferences', { data: { values: { chat: { temperature: 0.3, max_tokens: 512 } } } });
	await page.reload();
	await expect.poll(async () => (await profiles(page)).profiles.map((item) => [item.name, item.values])).toEqual([['הערכים הכלליים הקודמים', { temperature: 0.3 }]]);
	await expect.poll(async () => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { chat: object } }).values.chat).toEqual({ max_tokens: 512 });
	await page.reload();
	await expect(page.locator('h1:visible')).toBeVisible();
	expect((await profiles(page)).profiles).toHaveLength(1);
});

test('the prompt of the conversation comes from the library, and the arrow brings the default back', async ({ page }) => {
	await openChat(page);
	await page.request.post('/api/prompts', { data: { name: 'Plain', shortcut: 'plain', kind: 'writing', text: 'Answer in plain words.' } });
	await panel(page).getByRole('button', { name: 'מספריית ההנחיות' }).click();
	await page.getByRole('button', { name: /^Plain/ }).click();
	const field = panel(page).getByRole('textbox', { name: 'הנחיה לשיחה הזו' });
	await expect(field).toHaveValue('Answer in plain words.');
	await expect(field).toBeFocused();
	await panel(page).locator('[data-group="system"]').getByRole('button', { name: 'חזרה לברירת המחדל שבהגדרות' }).click();
	await expect(field).toHaveValue('');
});

test.describe('a model that the program loads by itself', () => {
	test('has no load button in the library, on its page and in the picker, and says why', async ({ page }) => {
		await openApp(page, 'models?kind=embedding', { live: { ...loaded, library }, level: 'advanced' });
		const row = page.locator(`.mrow`).filter({ hasText: 'Embed Small' });
		await expect(row).toContainText('נטען לבד לפי הצורך');
		await expect(row.getByRole('button', { name: /טעינה/ })).toHaveCount(0);
		await go(page, `models/${embedding.id}`);
		await expect(page.locator('h1:visible')).toContainText('Embed Small');
		await expect(page.getByRole('button', { name: /^(טעינה|טעינת המודל)/ })).toHaveCount(0);
		await expect(page.locator('[data-model-sampling]')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		await go(page, 'chat');
		await page.locator('.chat-head .model-chip').click();
		await expect(page.locator('[data-model="gemma-3-12b"]')).toBeVisible();
		await expect(page.locator(`[data-model="${embedding.id}"]`)).toHaveCount(0);
	});

	test('the menu of a model looks for its parts again, and says it', async ({ page }) => {
		await openApp(page, 'models', { live: { ...loaded, library }, level: 'advanced' });
		await page.locator('.mrow').filter({ hasText: 'Gemma 3 12B' }).locator('.mrow-actions [aria-haspopup="menu"]').click();
		const asked = page.waitForRequest((request) => request.url().endsWith('/api/library/parts') && request.postDataJSON()?.model === gemma.id);
		await page.getByRole('menuitem', { name: 'חיפוש רכיבים מחדש' }).click();
		await asked;
		await expect(toast(page)).toBeVisible();
	});
});
