// A model from its download to its deletion: the way to the downloads and back to the library, the sort by the last download, the
// permanent deletion, and the order of the model menu in the chat.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive } from './helpers';

const GB = 1024 ** 3;
const model = (index: number, extra: Record<string, unknown> = {}) => ({
	id: `m${index}`, display_name: `Model ${String(index).padStart(2, '0')}`, path: `C:/Models/model-${index}.gguf`, size_bytes: 2 * GB, favorite: false, available: true, missing: false, draft_only: false,
	last_used: 1000 - index, added_ms: 5000 + index, metadata: {}, ...extra
});
const library = (models: object[], revision = 3) => ({ models, revision, catalog_revision: 1 });
const runtime = (ids: string[], loaded: Record<string, string> = {}) => ({ data: ids.map((id) => ({ id, status: { value: loaded[id] ?? 'unloaded' } })), stale: false });
const many = Array.from({ length: 30 }, (_, index) => model(index));
const job = (status: string, extra: Record<string, unknown> = {}) => ({
	id: 'job-new', url: 'https://huggingface.co/x/new-GGUF/resolve/main/new-model.gguf', extra_urls: [], filename: 'new-model.gguf', quant: '', status, downloaded_bytes: GB, total_bytes: 2 * GB, verified_bytes: 0, bytes_per_second: 0,
	verify: '', error: '', path: 'C:/Models/new-model.gguf', created_at: 1, completed_at: null, ...extra
});
const fresh = model(99, { id: 'new-model', display_name: 'New model', path: 'C:/Models/new-model.gguf', last_used: 0, added_ms: 9_000_000 });

const row = (page: Page, name: string) => page.locator('.mrow', { hasText: name });
const picker = (page: Page) => page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });
const downloads = (...jobs: object[]) => ({ downloads: { jobs, directory: 'C:/Models' } });
const order = (page: Page) => picker(page).locator('[data-model]').evaluateAll((items) => items.map((item) => item.getAttribute('data-model')));

test.describe('a download that ends', () => {
	test('takes a user who watches it to the new model in the library, and marks it', async ({ page }) => {
		await openApp(page, 'discover/downloads', { live: { library: library(many), models: runtime(many.map((item) => item.id)), ...downloads(job('downloading')) } });
		await expect(page.locator('.dl-row')).toHaveCount(1);
		await pushLive(page, { library: library([...many, fresh], 4), ...downloads(job('completed')) });
		await expect(page).toHaveURL(/#\/models$/);
		const it = row(page, 'New model');
		await expect(it).toBeInViewport();
		await expect(it).toHaveAttribute('data-arrived', '');
		await expect(it).not.toHaveAttribute('data-arrived', '');
		await expect(it).toBeInViewport();
		// The downloads show only what is still on its way.
		await go(page, 'discover/downloads');
		await expect(page.locator('.dl-row')).toHaveCount(0);
		await expect(page.locator('#models-panel')).toContainText('אין הורדות פעילות');
	});

	test('waits for the library, and goes to the category of the model', async ({ page }) => {
		await openApp(page, 'discover/downloads', { live: { library: library(many), ...downloads(job('verifying')) } });
		await expect(page.locator('.dl-row')).toHaveCount(1);
		await pushLive(page, downloads(job('completed')));
		await expect(page.locator('.dl-row')).toHaveCount(0);
		await expect(page).toHaveURL(/downloads$/);
		await pushLive(page, { library: library([...many, { ...fresh, purpose: 'embedding' }], 4) });
		await expect(page).toHaveURL(/#\/models\?kind=embedding$/);
		await expect(row(page, 'New model')).toBeVisible();
	});

	test('only tells a user on another screen, with a way there that clears a search', async ({ page }) => {
		await openApp(page, 'models', { live: { library: library(many), ...downloads(job('downloading')) } });
		const search = page.getByRole('searchbox', { name: 'חיפוש מודל' }).or(page.getByRole('textbox', { name: 'חיפוש מודל' }));
		await search.fill('Model 07');
		await expect(page.locator('.mrow')).toHaveCount(1);
		await pushLive(page, { library: library([...many, fresh], 4), ...downloads(job('completed')) });
		const toast = page.locator('.toast');
		await expect(toast).toContainText('New model ירד ונמצא בספרייה.');
		await expect(page.locator('.mrow')).toHaveCount(1);
		await toast.getByRole('button', { name: 'הצגה' }).click();
		await expect(search).toHaveValue('');
		await expect(row(page, 'New model')).toBeInViewport();
	});

	test('does not move the user while another download runs', async ({ page }) => {
		const other = job('downloading', { id: 'job-other', filename: 'other.gguf', path: 'C:/Models/other.gguf' });
		await openApp(page, 'discover/downloads', { live: { library: library(many), ...downloads(job('downloading'), other) } });
		await expect(page.locator('.dl-row')).toHaveCount(2);
		await pushLive(page, { library: library([...many, fresh], 4), ...downloads(job('completed'), other) });
		await expect(page.locator('.toast')).toContainText('New model ירד');
		await expect(page).toHaveURL(/downloads$/);
		await expect(page.locator('.dl-row')).toHaveCount(1);
	});

	test('of a file that is here already leads to its model', async ({ page }) => {
		const here = model(50, { display_name: 'Here already', path: 'C:/Models/Qwen4-4B-Instruct-Q4_K_M.gguf' });
		await openApp(page, 'discover', { live: { library: library([...many, here]) } });
		await page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ }).fill('Qwen/Qwen4-4B-Instruct-GGUF');
		await page.locator('.result[data-repo="Qwen/Qwen4-4B-Instruct-GGUF"]').getByRole('button', { name: /^הורדה של/ }).click();
		await expect(page.locator('.toast')).toContainText('Here already כבר נמצא במחשב.');
		await expect(page).toHaveURL(/#\/models$/);
		await expect(row(page, 'Here already')).toBeInViewport();
	});
});

test('the library sorts by the last download', async ({ page }) => {
	await openApp(page, 'models', { live: { library: library([model(1), model(2), model(3, { added_ms: 1 })]) } });
	const names = () => page.locator('.mrow [data-model-name]').allTextContents().then((list) => list.map((text) => text.trim()));
	await expect.poll(names).toEqual(['Model 01', 'Model 02', 'Model 03']);
	await page.getByRole('combobox', { name: 'מיון' }).selectOption({ label: 'לפי הורדה אחרונה' });
	await expect.poll(names).toEqual(['Model 02', 'Model 01', 'Model 03']);
});

test.describe('a permanent deletion', () => {
	test('says what it deletes, and deletes only after a yes', async ({ page }) => {
		await openApp(page, 'models', { live: { library: library([model(1), model(2, { shared_part: 'C:/Models/mmproj.gguf' })]), models: runtime(['m1', 'm2'], { m2: 'loaded' }) } });
		const remove = async () => {
			await row(page, 'Model 02').getByRole('button', { name: 'עוד' }).click();
			await page.getByRole('menuitem', { name: 'מחיקה לצמיתות מהמחשב' }).click();
		};
		await remove();
		const ask = page.getByRole('alertdialog');
		await expect(ask).toContainText('למחוק את Model 02 מהמחשב?');
		await expect(ask).toContainText('יתפנו 2GB בכונן');
		await expect(ask).toContainText('אי אפשר לבטל את המחיקה');
		await expect(ask).toContainText('המודל טעון עכשיו, ולכן הוא ייפרק קודם.');
		await expect(ask).toContainText('כי מודל אחר משתמש בו');
		await expect(ask).toContainText('C:/Models/model-2.gguf');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(ask).toBeHidden();
		await expect(row(page, 'Model 02')).toHaveCount(1);
		// While it writes an answer nothing is deleted.
		await page.request.post('/api/test/busy-delete', { data: { busy: true } });
		await remove();
		await ask.getByRole('button', { name: 'מחיקה לצמיתות' }).click();
		await expect(page.locator('.toast.error')).toContainText('Model 02');
		await expect(row(page, 'Model 02')).toHaveCount(1);
		await page.request.post('/api/test/busy-delete', { data: { busy: false } });
		await remove();
		await ask.getByRole('button', { name: 'מחיקה לצמיתות' }).click();
		await expect(row(page, 'Model 02')).toHaveCount(0);
		await expect(page.locator('.toast:not([inert])')).toContainText('Model 02 נמחק מהמחשב. התפנו 2GB.');
	});

	test('from the model page goes back to the library', async ({ page }) => {
		await openApp(page, 'models/m1', { live: { library: library([model(1), model(2)]), models: runtime(['m1', 'm2']) } });
		await page.locator('.head-actions').getByRole('button', { name: 'עוד' }).click();
		await page.getByRole('menuitem', { name: 'מחיקה לצמיתות מהמחשב' }).click();
		await page.getByRole('alertdialog').getByRole('button', { name: 'מחיקה לצמיתות' }).click();
		await expect(page).toHaveURL(/#\/models$/);
		await expect(page.locator('.mrow')).toHaveCount(1);
	});
});

test.describe('the model menu of the chat', () => {
	const models = [model(1, { last_loaded: 100 }), model(2, { favorite: true }), model(3, { last_loaded: 300 }), model(4, { last_loaded: 200, favorite: true }), model(5)];

	test('has the model that was loaded last at the top, whatever is a favorite', async ({ page }) => {
		await openApp(page, 'chat', { live: { library: library(models), models: runtime(models.map((item) => item.id), { m3: 'loaded' }) } });
		await page.locator('.model-chip').click();
		await expect.poll(() => order(page)).toEqual(['m3', 'm4', 'm1', 'm5', 'm2']);
	});

	test('asks before it loads a model that does not fit, and a no changes nothing', async ({ page }) => {
		const large = model(9, { display_name: 'Too large', size_bytes: 20 * GB });
		await openApp(page, 'chat', { live: { library: library([...models, large]), models: runtime([...models, large].map((item) => item.id), { m3: 'loaded' }) } });
		await expect(page.locator('.model-chip')).toContainText('Model 03');
		await page.locator('.model-chip').click();
		await expect(picker(page).locator('[data-model="m9"]')).toContainText('לא מתאים למחשב הזה');
		await picker(page).locator('[data-model="m9"]').click();
		const ask = page.getByRole('alertdialog');
		await expect(ask).toContainText('Too large לא מתאים למחשב הזה');
		await ask.getByRole('button', { name: 'ביטול' }).click();
		await expect(ask).toBeHidden();
		await expect(page.locator('.model-chip')).toContainText('Model 03');
	});

	test('shows only the favorites with its star, and remembers it', async ({ page }) => {
		await openApp(page, 'chat', { live: { library: library(models), models: runtime(models.map((item) => item.id), { m3: 'loaded' }) } });
		await page.locator('.model-chip').click();
		const star = picker(page).getByRole('button', { name: 'רק מועדפים' });
		await expect(star).toHaveAttribute('aria-pressed', 'false');
		await star.click();
		await expect.poll(() => order(page)).toEqual(['m4', 'm2']);
		expect(await axe(page)).toEqual([]);
		await expect.poll(async () => (await (await page.request.get('/api/ui-preferences')).json()).values.favoritesOnly).toBe(true);
		await page.keyboard.press('Escape');
		await page.locator('.model-chip').click();
		await expect.poll(() => order(page)).toEqual(['m4', 'm2']);
		// Without favorites there is no star, and nothing is hidden.
		await pushLive(page, { library: library(models.map((item) => ({ ...item, favorite: false })), 5) });
		await expect(star).toHaveCount(0);
		await expect(picker(page).locator('[data-model]')).toHaveCount(5);
	});
});
