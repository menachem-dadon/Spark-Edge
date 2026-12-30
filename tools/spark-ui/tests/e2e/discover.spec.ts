// "Discover and download": the card of a model, the list of files that comes when a card is near, and the models saved for later.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, said } from './helpers';

const GB = 1024 ** 3;
const LADDER = (number: number) => `lab/Ladder-${String(number).padStart(2, '0')}-8B-GGUF`;
const QWEN = 'Qwen/Qwen4-4B-Instruct-GGUF';
const card = (page: Page, repo: string) => page.locator(`.result[data-repo="${repo}"]`);
const box = (page: Page) => page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ });
const mark = (page: Page, repo: string) => card(page, repo).locator('.save-btn');
const asked = async (page: Page) => (await (await page.request.get('/api/test/catalogs-asked')).json()) as string[];
const savedRepos = (page: Page) => page.locator('[data-saved] .result').evaluateAll((list) => list.map((item) => item.getAttribute('data-repo')));

// What the manager keeps for a model that was saved: one version of 8 billion weights.
const kept = (repo: string, gb: number, at: number, more: object = {}) => ({
	repo, name: repo.split('/')[1]!.replace('-GGUF', ''), owner: repo.split('/')[0], params: 8e9, files: [{ name: 'm-Q4_K_M.gguf', quant: 'Q4_K_M', size_bytes: gb * GB }], best: 'm-Q4_K_M.gguf', vision: [], mtp: [], at, withVision: '', withMtp: '', ...more
});

async function withSaved(page: Page, models: object[], free: number) {
	await openApp(page, 'discover');
	await page.request.post('/api/ui-preferences', { data: { values: { savedModels: models } } });
	await page.route('**/api/hardware', async (route) => {
		const response = await route.fetch();
		const hardware = await response.json();
		await route.fulfill({ response, json: { ...hardware, drive: { ...hardware.drive, free_bytes: free * GB } } });
	});
	await page.reload();
	await expect(page.locator('[data-saved]')).toBeVisible();
}

test.describe('the card of a model', () => {
	test('gets its list of files when it comes near, and not before', async ({ page }) => {
		await openApp(page, 'discover');
		await box(page).fill('ladder');
		await expect(page.locator('.result')).toHaveCount(20);
		await expect(card(page, LADDER(1)).locator('.works')).toContainText('מתאים לזיכרון');
		await page.waitForTimeout(500);
		const first = await asked(page);
		expect(first.length).toBeGreaterThan(3);
		expect(first.length).toBeLessThan(18);
		await card(page, LADDER(20)).scrollIntoViewIfNeeded();
		await expect(card(page, LADDER(20)).locator('.works')).toContainText('גרסה מומלצת: Q4_K_M');
		// Every card that was near has its details, and nothing was asked twice.
		await expect(page.getByText('טוען את פרטי המודל')).toHaveCount(0);
		const all = await asked(page);
		expect(new Set(all).size).toBe(all.length);
	});

	test('one at a time opens its versions, and those that do not fit this computer are folded', async ({ page }) => {
		await openApp(page, 'discover');
		await box(page).fill('ladder');
		const one = card(page, LADDER(1));
		await one.getByRole('button', { name: 'כל הגרסאות של Ladder-01-8B' }).click();
		await expect(one.locator('tbody tr')).toHaveCount(2);
		await expect(one.locator('tbody tr').first()).toContainText('איזון טוב בין איכות לגודל');
		await one.getByRole('button', { name: 'עוד גרסה אחת שלא מתאימה למחשב הזה' }).click();
		await expect(one.locator('tbody tr')).toHaveCount(3);
		await expect(one.locator('tr[data-version="F16"]')).toContainText('חסרים');
		// The keyboard goes from one version to the next.
		await one.getByRole('radio').first().focus();
		await page.keyboard.press('ArrowDown');
		await expect(one.locator('tr[data-version="Q8_0"]')).toHaveClass(/\bon\b/);
		await expect(one.locator('.works').first()).toContainText('גרסה שנבחרה: Q8_0');
		await expect(one.getByRole('button', { name: /^הורדה של/ })).toHaveText('הורדה, 8.5GB');
		expect(await axe(page)).toEqual([]);
		// A version that does not fit asks before it downloads.
		await one.locator('tr[data-version="F16"]').click();
		await one.getByRole('button', { name: /^הורדה של/ }).click();
		await expect(page.locator('[data-ask="fit"]')).toBeVisible();
		await page.keyboard.press('Escape');

		await card(page, LADDER(2)).locator('.versions').click();
		await expect(one.locator('table')).toHaveCount(0);
		await expect(card(page, LADDER(2)).locator('table')).toBeVisible();
	});

	test('with many versions goes from the smallest to the largest, and the button stays in sight', async ({ page }) => {
		await openApp(page, 'discover');
		await box(page).fill('ladder');
		const it = card(page, LADDER(3));
		await expect(it.locator('.works')).toContainText('גרסה מומלצת: Q4_K_M');
		await it.locator('.versions').click();
		await expect(it.locator('tbody tr')).toHaveCount(20);
		const codes = await it.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-version')));
		expect([codes[0], codes.at(-1)]).toEqual(['UD-IQ1_S', 'Q8_0']);
		expect(codes.indexOf('Q3_K_M')).toBeLessThan(codes.indexOf('Q4_K_M'));
		// The table is longer than the window, and the button is over its end.
		const button = it.getByRole('button', { name: /^הורדה של/ });
		await it.locator('thead').scrollIntoViewIfNeeded();
		await expect(it.locator('tbody tr').last()).not.toBeInViewport();
		await expect(button).toBeInViewport({ ratio: 1 });
		await button.click({ trial: true });
		// A version that the keyboard comes to is not under the button.
		const radio = it.getByRole('radio');
		await radio.nth(9).focus();
		for (let step = 0; step < 9; step++) await page.keyboard.press('ArrowDown');
		await expect(radio.nth(18)).toBeFocused();
		await expect.poll(async () => (await radio.nth(18).boundingBox())!.y + 16 < (await it.locator('.sum').boundingBox())!.y).toBe(true);
		await it.locator('.sum').scrollIntoViewIfNeeded();
		expect(await axe(page)).toEqual([]);
	});

	test('says that its details did not come, and asks again', async ({ page }) => {
		await openApp(page, 'discover');
		await page.route('**/api/downloads/catalog?*', (route) => route.abort());
		await box(page).fill('qwen4');
		const it = card(page, QWEN);
		await expect(it).toContainText('פרטי המודל לא נטענו');
		await page.unroute('**/api/downloads/catalog?*');
		await it.getByRole('button', { name: 'ניסיון נוסף' }).click();
		await expect(it.locator('.works')).toContainText('גרסה מומלצת: Q4_K_M');
	});
});

test.describe('the models that are saved for later', () => {
	test('are shown before a search with what was chosen, and nothing is asked from Hugging Face', async ({ page }) => {
		await openApp(page, 'discover');
		await box(page).fill('qwen4');
		const it = card(page, QWEN);
		await expect(it.locator('.works')).toBeVisible();
		await mark(page, QWEN).click();
		await expect(mark(page, QWEN)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('.toast')).toContainText('Qwen4-4B-Instruct נוסף ל"שמורים להורדה".');
		await it.locator('.versions').click();
		await it.locator('tr[data-version="Q8_0"]').click();
		await box(page).fill('');
		await expect(page.locator('[data-saved]')).toContainText('נשמר היום');
		await expect(it.locator('[data-why]')).toContainText('אפשר להוריד עכשיו');

		// Another day: the program opens again.
		const before = (await asked(page)).length;
		await page.reload();
		await expect(it.locator('.works').first()).toContainText('גרסה שנבחרה: Q8_0');
		await expect(it.getByRole('button', { name: /^הורדה של/ })).toHaveText('הורדה, 4.3GB');
		expect(await axe(page)).toEqual([]);
		expect((await asked(page)).length).toBe(before);
		await it.getByRole('button', { name: /^הורדה של/ }).click();
		await expect(page).toHaveURL(/#\/discover\/downloads$/);
		const { jobs } = await (await page.request.get('/api/downloads')).json();
		expect(jobs.at(-1).url).toContain('Qwen4-4B-Instruct-Q8_0.gguf');

		// It stays until the download ends.
		await go(page, 'discover');
		await expect(it.getByRole('button', { name: 'Qwen4-4B-Instruct כבר בהורדה' })).toBeDisabled();
		await pushLive(page, { downloads: { directory: 'C:/Models', jobs: [{ ...jobs.at(-1), status: 'completed', completed_at: Math.floor(Date.now() / 1000) + 5 }] } });
		await expect(page.locator('[data-saved]')).toHaveCount(0);
		const { values } = await (await page.request.get('/api/ui-preferences')).json();
		expect(values.savedModels).toEqual([]);
	});

	test('are in the order that helps, and each says why', async ({ page }) => {
		const now = Date.now();
		const day = 86_400_000;
		await withSaved(page, [
			kept('lab/Too-Big-GGUF', 40, now),
			kept('lab/Qwen3-30B-A3B-GGUF', 17, now - 1, { params: 30.5e9, moe: true, active: 3e9 }),
			kept('lab/No-Room-GGUF', 7, now - 2),
			kept('lab/Old-GGUF', 3, now - 9 * day),
			kept('lab/New-GGUF', 3, now - day)
		], 5);
		expect(await savedRepos(page)).toEqual(['lab/New-GGUF', 'lab/Old-GGUF', 'lab/No-Room-GGUF', 'lab/Qwen3-30B-A3B-GGUF', 'lab/Too-Big-GGUF']);
		const why = (repo: string) => card(page, repo).locator('[data-why]');
		await expect(why('lab/New-GGUF')).toHaveText(/אפשר להוריד עכשיו.*נשמר אתמול/);
		await expect(why('lab/Old-GGUF')).toContainText('נשמר לפני 9 ימים');
		await expect(why('lab/No-Room-GGUF')).toContainText('חסרים 2GB בכונן');
		await expect(why('lab/Qwen3-30B-A3B-GGUF')).toContainText('כבר יש אצלך: Qwen3 30B A3B');
		await expect(card(page, 'lab/Too-Big-GGUF').locator('.works').first()).toContainText('לא מתאים');
		expect(await axe(page)).toEqual([]);
		await why('lab/No-Room-GGUF').getByRole('link', { name: 'פינוי מקום' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);
	});

	test('leave the recommended ones, and come back there when the mark is taken off', async ({ page }) => {
		await openApp(page, 'discover');
		const repo = 'unsloth/Qwen3.5-4B-GGUF';
		const recommended = page.locator('[data-suggestions] .result');
		await expect(recommended).toHaveCount(4);
		await mark(page, repo).click();
		await expect(page.locator('[data-saved] .result')).toHaveCount(1);
		await expect(page.locator(`[data-suggestions] .result[data-repo="${repo}"]`)).toHaveCount(0);
		await expect(recommended).toHaveCount(4);
		await mark(page, repo).click();
		await expect(page.locator('[data-saved]')).toHaveCount(0);
		await expect(page.locator(`[data-suggestions] .result[data-repo="${repo}"]`)).toHaveCount(1);
		await page.locator('.toast').getByRole('button', { name: 'ביטול' }).click();
		await expect(page.locator('[data-saved] .result')).toHaveCount(1);
	});

	test('a mark that was not saved goes back, and the user is told', async ({ page }) => {
		await openApp(page, 'discover');
		await page.route('**/api/ui-preferences', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
		await mark(page, 'unsloth/Qwen3.5-4B-GGUF').click();
		await expect(page.locator('.toast.error')).toContainText('הרשימה "שמורים להורדה" לא נשמרה');
		await expect(page.locator('[data-saved]')).toHaveCount(0);
	});

	test('a version that is gone from Hugging Face opens the others instead of a download', async ({ page }) => {
		await withSaved(page, [kept(LADDER(3), 4, Date.now())], 100);
		const it = card(page, LADDER(3));
		await it.getByRole('button', { name: /^הורדה של/ }).click();
		await expect(it).toContainText('הגרסה הקודמת כבר לא נמצאת במאגר');
		await expect(it.locator('tbody tr').first()).toBeVisible();
		await expect(page).toHaveURL(/#\/discover$/);
		await expect(said(page)).toBeEmpty();
	});
});
