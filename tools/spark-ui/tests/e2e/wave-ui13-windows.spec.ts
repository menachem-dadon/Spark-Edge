// Wave UI-13, part 5: the four shapes that took the place of the side sheets. A window in the middle, a small form beside what it
// changes, a panel beside the conversation, and a screen for a place that people come back to.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, openApp, type OpenOptions } from './helpers';
import { composer, loaded, open, row, store } from './ui11-helpers';

const dialog = (page: Page) => page.getByRole('dialog');
const place = (page: Page) => page.locator('.chat-main .page');
const footLink = (page: Page, name: string | RegExp) => page.locator('.conv-foot').getByRole('link', { name });
const panel = (page: Page) => page.locator('.side-panel');
const box = async (target: Locator) => (await target.boundingBox())!;

// Each window: how it opens, and how wide it is.
const windows: [name: string, route: string, press: (page: Page) => Promise<void>, width: number][] = [
	['add a model', 'models', (page) => page.locator('.head-actions .btn').filter({ hasText: /הוספה מהמחשב|Add from computer/ }).click(), 560],
	['a new project', 'chat', (page) => page.locator('.conv-proj.add').click(), 560],
	['an access key', 'server', (page) => page.getByRole('button', { name: /יצירת מפתח|Create a key/ }).click(), 420],
	['an MCP server', 'tools/servers', (page) => page.locator('.head-actions .btn-primary').click(), 560],
	['a backup', 'settings/privacy', (page) => page.getByRole('button', { name: /^(ייצוא|Export)$/ }).first().click(), 560],
	[
		'an export',
		'chat',
		async (page) => {
			await row(page, 'Plan').click({ button: 'right' });
			await page.getByRole('menuitem', { name: /^(ייצוא|Export)$/ }).click();
		},
		760
	]
];

for (const locale of ['he', 'en'] as const) {
	test(`every window stands in the middle, with its main button at the end of the last row, ${locale}`, async ({ page }) => {
		await openApp(page, 'chat', { locale, level: 'advanced', live: loaded });
		await store(page, 'Plan', ['a', 'b']);
		for (const [name, route, press, width] of windows) {
			await go(page, route);
			await press(page);
			await expect(dialog(page), name).toBeVisible();
			await page.waitForTimeout(250);
			const frame = await box(page.locator('.window'));
			expect(frame.width, name).toBe(width);
			expect(Math.abs(frame.x + frame.width / 2 - 700), name).toBeLessThanOrEqual(1);
			expect(frame.y + frame.height, name).toBeLessThanOrEqual(900);
			const foot = await box(page.locator('.window-foot'));
			const main = await box(page.locator('.window-foot .btn-primary'));
			const gap = locale === 'he' ? main.x - foot.x : foot.x + foot.width - main.x - main.width;
			expect(gap, name).toBeCloseTo(20, 0);
			expect(await axe(page), name).toEqual([]);
			await page.keyboard.press('Escape');
			await expect(dialog(page), name).toHaveCount(0);
		}
	});
}

test('a press beside a window closes it, but not after something was typed; Esc closes it, and the focus goes back', async ({ page }) => {
	await open(page);
	const opener = page.getByRole('button', { name: 'פרויקט חדש' });
	const beside = () => page.mouse.click(20, 300);
	await opener.click();
	await expect(dialog(page)).toBeVisible();
	await beside();
	await expect(dialog(page)).toHaveCount(0);

	await opener.click();
	const name = dialog(page).getByRole('textbox', { name: 'שם', exact: true });
	await name.fill('Books');
	await beside();
	await page.waitForTimeout(300);
	await expect(name).toHaveValue('Books');
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toHaveCount(0);
	await expect(opener).toBeFocused();
});

test('in a narrow window it takes almost the whole width, and its last row stays in sight', async ({ page }) => {
	await page.setViewportSize({ width: 480, height: 520 });
	await openApp(page, 'tools/servers', { level: 'advanced' });
	await page.locator('.head-actions .btn-primary').click();
	await expect(dialog(page)).toBeVisible();
	await page.waitForTimeout(250);
	const frame = await box(page.locator('.window'));
	expect(frame.width).toBeGreaterThanOrEqual(448);
	expect(frame.x).toBeGreaterThan(0);
	expect(frame.y + frame.height).toBeLessThanOrEqual(520);
	await expect(page.locator('.window-foot .btn-primary')).toBeInViewport();
});

for (const locale of ['he', 'en'] as const) {
	test(`a new name for a model is a small form under its row, ${locale}`, async ({ page }) => {
		await openApp(page, 'models', { locale });
		const model = page.locator('[data-model="gemma-3-12b"]');
		const more = model.getByRole('button', { name: /^(עוד|More)$/ });
		const rename = async () => {
			await more.click();
			await page.getByRole('menuitem', { name: /שינוי השם שמוצג|Change the shown name|Rename/ }).click();
			await expect(page.locator('.form-pop input')).toBeFocused();
			await page.waitForTimeout(200);
		};
		await rename();
		const form = await box(page.locator('.form-pop'));
		const title = await box(model.locator('[data-model-name]'));
		expect(form.width).toBe(420);
		expect(form.y).toBeGreaterThan(title.y);
		expect(form.y - title.y - title.height).toBeLessThan(20);
		// It starts where the name starts.
		expect(Math.abs(locale === 'he' ? form.x + form.width - title.x - title.width : form.x - title.x)).toBeLessThanOrEqual(2);
		await expect(page.locator('.window-overlay')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);

		// What was typed stays after a press beside it, and Esc leaves it.
		await page.locator('.form-pop input').fill('Mine');
		await page.locator('.page-title:visible').click();
		await expect(page.locator('.form-pop input')).toHaveValue('Mine');
		await page.locator('.form-pop input').press('Escape');
		await expect(page.locator('.form-pop')).toHaveCount(0);
		await expect(model.locator('[data-model-name]')).toHaveText('Gemma 3 12B');
		await rename();
		await page.keyboard.type('Mine');
		await page.keyboard.press('Enter');
		await expect(page.locator('.form-pop')).toHaveCount(0);
		await expect(model.locator('[data-model-name]')).toHaveText('Mine');
	});
}

test.describe('the prompt library and the recycle bin', () => {
	test('stand in the place of the conversation, and the arrow brings it back as it was', async ({ page }) => {
		await open(page);
		const id = await store(page, 'Long talk', Array.from({ length: 30 }, (_, index) => `line ${index}\n\nmore of it`));
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai').last()).toBeVisible();
		await composer(page).fill('a draft');
		await footLink(page, 'ספריית הנחיות').click();
		await expect(page).toHaveURL(/#\/chat\/prompts$/);
		await expect(page.locator('.chat-head').getByRole('heading', { name: 'ספריית הנחיות' })).toBeVisible();
		await expect(place(page).getByRole('textbox', { name: 'חיפוש הנחיה' })).toBeFocused();
		await expect(footLink(page, 'ספריית הנחיות')).toHaveAttribute('aria-current', 'page');
		await expect(row(page, 'Long talk')).toBeVisible();
		await expect(composer(page)).toHaveCount(0);
		// Only what belongs to it stands in the head.
		await expect(page.locator('.chat-head :is([data-toggle="inspector"], .model-actions, [data-action="compare"])')).toHaveCount(0);
		// The settings are closed for the keyboard too, not only out of sight.
		await expect(page.locator('.inspector')).toHaveJSProperty('inert', true);
		expect(await axe(page)).toEqual([]);

		await footLink(page, /סל המחזור/).click();
		await expect(place(page)).toContainText('הסל ריק');
		await expect(footLink(page, 'ספריית הנחיות')).not.toHaveAttribute('aria-current', 'page');
		await page.locator('.chat-head').getByRole('link', { name: 'חזרה' }).click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${id}$`));
		await expect(composer(page)).toHaveValue('a draft');
		await expect(composer(page)).toBeFocused();
	});

	test('go back to the screen they were opened from, or to the conversations after a new load', async ({ page }) => {
		await open(page);
		await page.request.delete(`/api/conversations/${await store(page, 'Old', ['a', 'b'])}`);
		await go(page, 'settings/privacy');
		await page.getByRole('button', { name: 'פתיחה' }).click();
		await expect(place(page).getByRole('listitem')).toHaveCount(1);
		await page.locator('.chat-head').getByRole('link', { name: 'חזרה' }).click();
		await expect(page).toHaveURL(/#\/settings\/privacy$/);

		// A clean load: another hash in the same page would load the app twice.
		await page.goto('about:blank');
		await page.goto('/#/chat/bin');
		await expect(place(page).getByRole('listitem')).toHaveCount(1);
		await page.locator('.chat-head').getByRole('link', { name: 'חזרה' }).click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(composer(page)).toBeFocused();
	});

	test('a prompt goes to the conversation that the library was opened from', async ({ page }) => {
		await open(page);
		const id = await store(page, 'Talk', ['a', 'b']);
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai')).toBeVisible();
		await footLink(page, 'ספריית הנחיות').click();
		await place(page).getByRole('button', { name: 'שימוש בהנחיה "סיכום בחמש נקודות"' }).click();
		await expect(page).toHaveURL(new RegExp(`#/chat/${id}$`));
		await expect(composer(page)).toHaveValue(/^סכם את הטקסט הבא/);
		await expect(composer(page)).toBeFocused();
	});

	test('a conversation that was deleted meanwhile is not opened by the arrow', async ({ page }) => {
		await open(page);
		const id = await store(page, 'Talk', ['a', 'b']);
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai')).toBeVisible();
		await footLink(page, /סל המחזור/).click();
		await row(page, 'Talk').hover();
		await row(page, 'Talk').getByRole('button', { name: /פעולות על/ }).click();
		await page.getByRole('menuitem', { name: 'העברה לסל המחזור' }).click();
		await expect(place(page).getByRole('listitem')).toHaveCount(1);
		await expect(page).toHaveURL(/#\/chat\/bin$/);
		await page.locator('.chat-head').getByRole('link', { name: 'חזרה' }).click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(page.locator('.new-chat')).toBeVisible();
	});
});

test.describe('an attached file beside the conversation', () => {
	async function withFile(page: Page, options: OpenOptions = {}) {
		await open(page, options);
		await page.locator('input[type="file"]').first().setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the notes of the meeting') });
		const file = page.locator('.composer').getByRole('button', { name: /תצוגה של notes.txt|notes\.txt/ }).first();
		await file.click();
		await expect(panel(page)).toContainText('the notes of the meeting');
		return file;
	}

	test('leaves the conversation in use, and Esc gives the focus back to the file', async ({ page }) => {
		const file = await withFile(page, { level: 'advanced' });
		await expect(panel(page).locator('[data-side-close]')).toBeFocused();
		await expect(page.locator('.cover-dim')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		const conversation = await box(page.locator('.composer'));
		const beside = await box(panel(page));
		expect(beside.x + beside.width <= conversation.x || beside.x >= conversation.x + conversation.width).toBe(true);
		await composer(page).fill('about the file');
		await expect(panel(page)).toBeVisible();
		await panel(page).locator('[data-side-close]').focus();
		await page.keyboard.press('Escape');
		await expect(panel(page)).toHaveCount(0);
		await expect(file).toBeFocused();
		await expect(composer(page)).toHaveValue('about the file');
	});

	test('leaves the buttons of the message box on one line', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await withFile(page, { level: 'advanced' });
		const chips = page.locator('.composer-row .chip');
		await expect(chips).toHaveCount(2);
		for (const chip of await chips.all()) {
			expect(await chip.locator('span').evaluate((text) => text.getBoundingClientRect().height)).toBeLessThan(24);
			expect((await box(chip)).height).toBeLessThan(31);
		}
		const row = await box(page.locator('.composer-row'));
		const send = await box(page.locator('.send-btn'));
		expect(send.x).toBeGreaterThanOrEqual(row.x);
	});

	test('gives its place to the settings of the conversation', async ({ page }) => {
		await withFile(page);
		await page.locator('.chat-head [data-toggle="inspector"]').click();
		await expect(panel(page)).toHaveCount(0);
		await expect(page.locator('.chat')).not.toHaveClass(/insp-closed/);
	});

	test('lies over the conversation in a narrow window', async ({ page }) => {
		await page.setViewportSize({ width: 900, height: 800 });
		await withFile(page);
		await expect(page.getByRole('dialog', { name: 'notes.txt' })).toBeVisible();
		await page.locator('[data-side-close]').click();
		await expect(panel(page)).toHaveCount(0);
	});
});

test('the settings over the conversation do not darken it', async ({ page }) => {
	await page.setViewportSize({ width: 1100, height: 800 });
	await open(page, { level: 'advanced' });
	const toggle = page.locator('.chat-head [data-toggle="inspector"]');
	if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
	const dim = page.locator('.cover-dim');
	await expect(dim).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
	await page.mouse.click(600, 300);
	await expect(page.locator('.chat')).toHaveClass(/insp-closed/);
});
