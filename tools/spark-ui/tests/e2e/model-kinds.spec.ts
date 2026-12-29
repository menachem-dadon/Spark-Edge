// The models screen by categories: language models as always, embedding and rerank models without a load button, and the
// dictation models with their downloads.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, said } from './helpers';

const GB = 1024 ** 3;
const entry = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, display_name: name, path: `C:/Models/${id}.gguf`, size_bytes: 0.5 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { params: 6e8 }, ...extra });
const chatModel = entry('qwen3-4b', 'Qwen3 4B');
const embedding = entry('qwen3-embedding', 'Qwen3 Embedding', { purpose: 'embedding' });
const reranker = entry('qwen3-reranker', 'Qwen3 Reranker', { purpose: 'rerank' });
const libraryOf = (...models: object[]) => ({ models, revision: 5, catalog_revision: 1 });
const all = { library: libraryOf(chatModel, embedding, reranker), models: { data: [chatModel, embedding, reranker].map(({ id }) => ({ id, status: { value: 'unloaded' } })), stale: false } };

const picker = (page: Page) => page.getByRole('group', { name: 'סוגי מודלים' });
const kind = (page: Page, name: RegExp) => picker(page).getByRole('button', { name });
const names = (page: Page) => page.locator('#models-panel [data-model-name] .row-link');
const row = (page: Page, id: string) => page.locator(`#models-panel [data-model="${id}"]`);
const speech = (page: Page, id: string) => page.locator(`[data-dictation="${id}"]`);
const setSpeech = (page: Page, data: Record<string, unknown>) => page.request.post('/api/test/voice', { data });
const savedVoice = async (page: Page) => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { voice?: Record<string, unknown> } }).values.voice;
const LANGUAGE = /^שפה/;
const EMBEDDING = /^הטמעה ודירוג/;
const DICTATION = /^הכתבה/;

test.describe('the categories', () => {
	test('language comes first, each category has its own address, and back returns', async ({ page }) => {
		await openApp(page, 'models', { live: all });
		await expect(kind(page, LANGUAGE)).toHaveAttribute('aria-pressed', 'true');
		await expect(kind(page, LANGUAGE)).toContainText('1');
		await expect(kind(page, EMBEDDING)).toContainText('2');
		await expect(names(page)).toHaveText(['Qwen3 4B']);
		await expect(row(page, chatModel.id).getByRole('button', { name: 'טעינה', exact: true })).toBeVisible();
		await kind(page, EMBEDDING).focus();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/#\/models\?kind=embedding$/);
		await expect(names(page)).toHaveText(['Qwen3 Embedding', 'Qwen3 Reranker']);
		await expect(kind(page, EMBEDDING)).toBeFocused();
		await page.reload();
		await expect(kind(page, EMBEDDING)).toHaveAttribute('aria-pressed', 'true');
		await expect(names(page)).toHaveCount(2);
		await kind(page, DICTATION).click();
		await expect(page).toHaveURL(/#\/models\?kind=dictation$/);
		await expect(page.locator('[data-dictation]')).toHaveCount(5);
		await page.goBack();
		await expect(kind(page, EMBEDDING)).toHaveAttribute('aria-pressed', 'true');
		await expect(names(page)).toHaveCount(2);
		await kind(page, LANGUAGE).click();
		await expect(page).toHaveURL(/#\/models$/);
		await expect(names(page)).toHaveText(['Qwen3 4B']);
		// A kind that does not exist is the language models.
		await go(page, 'models?kind=pictures');
		await expect(kind(page, LANGUAGE)).toHaveAttribute('aria-pressed', 'true');
	});

	test('the grid and the order stay in another category, and the search starts again', async ({ page }) => {
		await openApp(page, 'models', { live: all });
		await page.getByRole('button', { name: 'רשת' }).click();
		await page.getByRole('combobox', { name: 'מיון' }).selectOption({ label: 'לפי שם' });
		await page.getByRole('textbox', { name: 'חיפוש מודל' }).or(page.getByRole('searchbox', { name: 'חיפוש מודל' })).fill('4B');
		await kind(page, EMBEDDING).click();
		await expect(page.locator('.mcard')).toHaveCount(2);
		await expect(page.getByRole('combobox', { name: 'מיון' }).locator('option:checked')).toHaveText('לפי שם');
		await expect(page.getByRole('button', { name: 'ראייה' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'מועדפים' })).toBeVisible();
	});
});

test.describe('embedding and rerank', () => {
	test('has no load button in the row, in the menu and on the page, and the way back returns to it', async ({ page }) => {
		await openApp(page, 'models?kind=embedding', { live: all });
		await expect(row(page, embedding.id)).toContainText('נטען לבד לפי הצורך');
		await expect(row(page, embedding.id).getByRole('button', { name: /טעינה/ })).toHaveCount(0);
		await row(page, embedding.id).locator('.mrow-actions [aria-haspopup="menu"]').click();
		await expect(page.getByRole('menuitem', { name: 'הסרה מהספרייה' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: /טעינה/ })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await names(page).first().click();
		await expect(page.locator('h1:visible')).toContainText('Qwen3 Embedding');
		await expect(page.getByRole('button', { name: /טעינה|טעינת/ })).toHaveCount(0);
		await page.locator('main a[data-back]:visible').click();
		await expect(page).toHaveURL(/#\/models\?kind=embedding$/);
	});

	test('one that a program loaded shows it, only there, and can leave the memory', async ({ page }) => {
		const running = { data: [{ id: embedding.id, status: { value: 'loaded' } }], stale: false };
		await openApp(page, 'models', { live: { ...all, models: running } });
		await expect(page.locator('#models-panel h3.family')).toHaveCount(0);
		await kind(page, EMBEDDING).click();
		await expect(row(page, embedding.id).locator('.pill')).toHaveText('טעון');
		await expect(row(page, embedding.id).getByRole('button', { name: 'פריקה', exact: true })).toBeVisible();
	});

	test('is removed from the library, and comes back', async ({ page }) => {
		await openApp(page, 'models?kind=embedding', { live: all });
		await row(page, reranker.id).locator('.mrow-actions [aria-haspopup="menu"]').click();
		await page.getByRole('menuitem', { name: 'הסרה מהספרייה' }).click();
		await expect(names(page)).toHaveText(['Qwen3 Embedding']);
		await page.locator('.toast:not([inert])').getByRole('button', { name: /ביטול/ }).click();
		await expect(names(page)).toHaveCount(2);
	});

	test('an empty category says what it is for, and leads to a search of such models', async ({ page }) => {
		await openApp(page, 'models?kind=embedding');
		await expect(kind(page, EMBEDDING)).not.toContainText(/\d/);
		await expect(page.getByRole('heading', { name: 'עוד אין מודלי הטמעה ודירוג' })).toBeVisible();
		await expect(page.locator('.empty-lib')).toContainText('לחפש במסמכים');
		expect(await axe(page)).toEqual([]);
		const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/downloads/search');
		await page.locator('.empty-lib').getByRole('button', { name: 'הורדת מודל' }).click();
		await expect(page).toHaveURL(/#\/discover\?find=embedding$/);
		expect(new URL((await asked).url()).searchParams.get('q')).toBe('embedding');
	});

	test('a file of such a model that is added from the language models is shown in its category', async ({ page }) => {
		await openApp(page, 'models');
		await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
		await page.getByRole('dialog').getByRole('textbox').fill('D:/Files/bge-reranker.gguf');
		await page.getByRole('dialog').getByRole('button', { name: 'הוספה', exact: true }).click();
		await expect(page).toHaveURL(/#\/models\?kind=embedding$/);
		await expect(names(page)).toHaveText(['bge-reranker']);
	});

	test('a finished download leads to the page of the model', async ({ page }) => {
		const job = { id: 'a', url: '', filename: 'qwen3-embedding.gguf', quant: '', status: 'completed', downloaded_bytes: GB, total_bytes: GB, verified_bytes: GB, bytes_per_second: 0, verify: 'passed', error: '', path: embedding.path, created_at: 1, completed_at: 2 };
		await openApp(page, 'discover/downloads', { live: { ...all, downloads: { jobs: [job], directory: 'C:/Models' } } });
		await page.locator('.dl-row').getByRole('button', { name: 'לעמוד המודל' }).click();
		await expect(page).toHaveURL(new RegExp(`#/models/${embedding.id}$`));
	});
});

test.describe('dictation', () => {
	test('downloads, cancels, chooses and deletes a model, and offers no file from the computer', async ({ page }) => {
		await openApp(page, 'models?kind=dictation');
		await expect(page.locator('.page-head .btn')).toHaveCount(0);
		await expect(speech(page, 'ivrit-zipformer')).toContainText('מומלץ');
		await setSpeech(page, { hold: true });
		await speech(page, 'ivrit-zipformer').getByRole('button', { name: 'להוריד (69MB)' }).click();
		await expect(speech(page, 'ivrit-zipformer').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
		// Another category and back: the download goes on.
		await kind(page, LANGUAGE).click();
		await kind(page, DICTATION).click();
		await speech(page, 'ivrit-zipformer').getByRole('button', { name: 'ביטול ההורדה' }).click();
		await expect(speech(page, 'ivrit-zipformer').getByRole('button', { name: 'להוריד (69MB)' })).toBeVisible();
		await setSpeech(page, { hold: false, installed: ['ivrit-zipformer'] });
		await expect(speech(page, 'ivrit-zipformer').locator('.pill')).toHaveText('בשימוש');
		await expect(kind(page, DICTATION)).toContainText('1');
		await expect(page.locator('.page-sub')).toContainText('3 מודלים');
		await speech(page, 'whisper-small').getByRole('button', { name: 'להוריד (358MB)' }).click();
		await speech(page, 'whisper-small').getByRole('button', { name: 'להשתמש ב-Whisper small' }).click();
		await expect(speech(page, 'whisper-small').locator('.pill')).toHaveText('בשימוש');
		await expect(speech(page, 'ivrit-zipformer').locator('.pill')).toHaveCount(0);
		expect(await savedVoice(page)).toEqual({ hebrewModel: 'whisper-small' });
		await speech(page, 'ivrit-zipformer').getByRole('button', { name: 'מחיקת ivrit.ai Zipformer מהמחשב' }).click();
		await expect(said(page)).toContainText('נמחק מהמחשב');
		await expect(speech(page, 'ivrit-zipformer').getByRole('button', { name: 'להוריד (69MB)' })).toBeVisible();
	});

	test('the voice settings lead here, and it leads to them', async ({ page }) => {
		await openApp(page, 'settings/voice');
		await page.getByRole('button', { name: 'כל מודלי ההכתבה' }).click();
		await expect(page).toHaveURL(/#\/models\?kind=dictation$/);
		await page.getByRole('button', { name: 'הגדרות הקול' }).click();
		await expect(page.locator('[data-panel="voice"]')).toBeVisible();
	});

	test('a build without speech recognition says so', async ({ page }) => {
		await openApp(page, 'models?kind=dictation');
		await setSpeech(page, { available: false });
		await expect(page.locator('#models-panel .callout')).toContainText('אין רכיב תמלול');
		await expect(speech(page, 'whisper-tiny').getByRole('button', { name: 'להוריד (99MB)' })).toBeDisabled();
	});
});

for (const { locale, theme, width } of [
	{ locale: 'he', theme: 'light', width: 1400 },
	{ locale: 'en', theme: 'dark', width: 1400 },
	{ locale: 'he', theme: 'dark', width: 640 }
] as const) {
	test(`every category is accessible and fits the window: ${locale}, ${theme}, ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 800 });
		await openApp(page, 'models', { locale, theme, live: all });
		await setSpeech(page, { installed: ['ivrit-zipformer', 'whisper-base'] });
		for (const route of ['models', 'models?kind=embedding', 'models?kind=dictation']) {
			await go(page, route);
			await expect(page.locator(route.endsWith('dictation') ? '[data-dictation]' : '#models-panel [data-model]').first()).toBeVisible();
			expect(await axe(page), route).toEqual([]);
			const wide = await page.locator('.page-scroll').evaluate((area) => Math.max(area.scrollWidth - area.clientWidth, document.documentElement.scrollWidth - innerWidth));
			expect(wide, route).toBeLessThanOrEqual(0);
			if (process.env.SPARK_UI_SHOTS) await page.screenshot({ path: `${process.env.SPARK_UI_SHOTS}/${locale}-${theme}-${width}-${route.split('=')[1] ?? 'language'}.png` });
		}
	});
}

test('a new model in another category does not move the one that is open', async ({ page }) => {
	await openApp(page, 'models', { live: { ...all, library: libraryOf(chatModel) } });
	await expect(names(page)).toHaveText(['Qwen3 4B']);
	await pushLive(page, { library: libraryOf(chatModel, embedding) });
	await expect(kind(page, EMBEDDING)).toContainText('1');
	await expect(names(page)).toHaveText(['Qwen3 4B']);
});
