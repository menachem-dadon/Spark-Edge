// Wave UI-10: the parts of Windows (docs/UI10_PLAN_HE.md). The small window of a quick question, what Windows asks to open
// (a model file, a model of the taskbar menu, the Explorer menu), and the settings of the notifications and the shortcut.
// The window itself, the shortcut and the notifications belong to the manager (test_windows_entry.py and the C++ tests).
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, said } from './helpers';
import { answers, chatState, composer, loaded, send, toast } from './tools-helpers';

const GB = 1024 ** 3;
const QWEN = 'qwen3-30b-a3b';
const PATH = 'D:\\Models\\Test-4B-Q4_K_M.gguf';
const script = (page: Page, values: Record<string, unknown>) => page.request.post('/api/test/chat', { data: values });
const quick = (page: Page) => page.getByRole('main', { name: 'שאלה מהירה' });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'פתיחת קובץ מודל' });

// The messages of the page to its window, as WebView2 would get them.
async function inWindow(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const own = window as unknown as { sparkEdgeNative: boolean; sent: string[]; chrome: { webview: { postMessage: (text: string) => void } } };
		own.sparkEdgeNative = true;
		own.sent = [];
		own.chrome = { webview: { postMessage: (text) => own.sent.push(text) } };
	});
}
const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: string[] }).sent);

interface QuickOptions {
	theme?: 'light' | 'dark';
	locale?: 'he' | 'en';
	live?: Record<string, unknown>;
	native?: boolean;
}

async function openQuick(page: Page, { theme = 'light', locale = 'he', live = loaded, native = true }: QuickOptions = {}): Promise<void> {
	if (native) await inWindow(page);
	await page.setViewportSize({ width: 680, height: 540 });
	await page.request.post('/api/test/reset');
	if (locale !== 'he') await page.request.post('/api/application', { data: { locale, revision: 1 } });
	await page.request.post('/api/ui-preferences', { data: { values: { theme, level: 'basic', onboarding: 'done' } } });
	await page.request.post('/api/test/live', { data: live });
	await page.goto('/#/quick');
	await expect(composer(page)).toBeFocused();
}

// Opens an address that Windows asked for. The answer behind the token is the one of /api/open/take.
async function openFromWindows(page: Page, request: Record<string, unknown>, live?: Record<string, unknown>, onboarding?: 'new'): Promise<string> {
	await openApp(page, 'settings', { live, onboarding: 'done' });
	if (onboarding) await page.request.post('/api/ui-preferences', { data: { values: { onboarding: null } } });
	const { token } = (await (await page.request.post('/api/test/open', { data: request })).json()) as { token: string };
	await page.goto('about:blank');
	await page.goto(`/#/open/${token}`);
	return token;
}

const file = (extra: Record<string, unknown> = {}) => ({
	kind: 'file', path: PATH, filename: 'Test-4B-Q4_K_M.gguf', problem: null, known: null,
	model: { id: 'test-4b', display_name: 'Test 4B', path: PATH, size_bytes: 2.5 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'qwen3', params: 4e9, supports_tools: true } },
	...extra
});

test.describe('the window of a quick question', () => {
	test('shows only the question, and none of the parts of the main window', async ({ page }) => {
		await openQuick(page);
		await expect(quick(page).getByRole('heading', { level: 1, name: 'שאלה מהירה' })).toBeVisible();
		await expect(page.locator('.rail, .engine-strip, .app')).toHaveCount(0);
		await expect(page.locator('.composer').getByRole('button', { name: 'ספריית הנחיות' })).toHaveCount(0);
		// Nothing is cut, also in the smallest window.
		for (const size of [{ width: 680, height: 540 }, { width: 460, height: 320 }]) {
			await page.setViewportSize(size);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
			await expect(page.locator('.send-btn')).toBeInViewport({ ratio: 1 });
			await expect(quick(page).getByRole('button', { name: 'הסתרת החלון' })).toBeInViewport({ ratio: 1 });
		}
	});

	test('asks, answers and keeps the conversation in the window and in the list', async ({ page }) => {
		await openQuick(page);
		await script(page, { reply: 'ירושלים.' });
		await send(page, 'מה בירת ישראל?');
		await expect(answers(page)).toContainText('ירושלים.');
		await expect(page).toHaveURL(/#\/quick$/);
		await expect(composer(page)).toBeFocused();
		const { conversations } = await chatState(page);
		expect(conversations.some((item) => item.messages.some((message) => message.content.includes('מה בירת ישראל?')))).toBe(true);
		await quick(page).getByRole('button', { name: 'שאלה חדשה' }).click();
		await expect(answers(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
	});

	test('stays over other programs only while it has something to keep', async ({ page }) => {
		await openQuick(page);
		await expect.poll(async () => (await sent(page)).filter((item) => item.startsWith('quick:keep')).at(-1)).toBe('quick:keep:off');
		await composer(page).fill('טיוטה');
		await expect.poll(async () => (await sent(page)).at(-1)).toBe('quick:keep:on');
		await composer(page).fill('');
		await expect.poll(async () => (await sent(page)).at(-1)).toBe('quick:keep:off');
	});

	test('Esc closes a menu first, and then hides the window', async ({ page }) => {
		await openQuick(page);
		await page.locator('.model-chip').click();
		const picker = page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });
		await expect(picker).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(picker).toBeHidden();
		expect(await sent(page)).not.toContain('window:close');
		await page.keyboard.press('Escape');
		await expect.poll(() => sent(page)).toContain('window:close');
	});

	test('Esc stops an answer before it hides the window', async ({ page }) => {
		await openQuick(page);
		await script(page, { reply: 'ב'.repeat(200), chunk: 2, delayMs: 60 });
		await send(page, 'שאלה ארוכה');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		await composer(page).focus();
		await page.keyboard.press('Escape');
		await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
		expect(await sent(page)).not.toContain('window:close');
	});

	test('every other screen opens in the main window', async ({ page }) => {
		await openQuick(page);
		await script(page, { reply: 'תשובה.' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('תשובה.');
		const { conversations } = await chatState(page);
		const id = conversations.find((item) => item.messages.some((message) => message.content === 'שאלה'))?.id;
		await quick(page).getByRole('button', { name: 'המשך בחלון הראשי' }).click();
		await expect.poll(() => sent(page)).toContain(`quick:open:#/chat/${id}`);
		await expect(page).toHaveURL(/#\/quick$/);
		await expect(answers(page)).toHaveCount(0);
		// The shortcuts of the main window do nothing here.
		await page.keyboard.press('Control+k');
		await page.keyboard.press('Alt+2');
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(page).toHaveURL(/#\/quick$/);
	});

	test('in a browser the conversation goes on in the same tab', async ({ page }) => {
		await openQuick(page, { native: false });
		await script(page, { reply: 'תשובה.' });
		await send(page, 'שאלה');
		await expect(answers(page)).toContainText('תשובה.');
		await expect(quick(page).getByRole('button', { name: 'הסתרת החלון' })).toHaveCount(0);
		await quick(page).getByRole('button', { name: 'המשך בחלון הראשי' }).click();
		await expect(page).toHaveURL(/#\/chat\//);
		await expect(page.locator('.rail')).toBeVisible();
		await expect(answers(page)).toContainText('תשובה.');
	});

	test('the main window shows an answer that the small window still writes', async ({ page, context }) => {
		await openQuick(page);
		const main = await context.newPage();
		await main.goto('/#/chat');
		await expect(main.locator('.engine-strip')).not.toHaveAttribute('data-state', 'offline');
		await script(page, { reply: 'א'.repeat(30) + ' הסוף.', chunk: 2, delayMs: 15, holdAt: 5 });
		await send(page, 'שאלה משותפת');
		await expect(answers(page)).toContainText('אא');
		await main.locator('.conv', { hasText: 'שאלה משותפת' }).click();
		await expect(main.locator('.msg-ai.streaming')).toContainText('אא');
		await script(page, { holdAt: null });
		await expect(answers(main)).toContainText('הסוף.');
		await expect(answers(page)).toContainText('הסוף.');
		await expect(main.locator('.msg-ai.streaming')).toHaveCount(0);
	});

	for (const [theme, locale] of [['light', 'he'], ['dark', 'he'], ['light', 'en'], ['dark', 'en']] as const) {
		test(`has no accessibility problems, ${theme} ${locale}`, async ({ page }) => {
			await openQuick(page, { theme, locale });
			expect(await axe(page)).toEqual([]);
			await send(page, 'שאלה');
			await expect(page.locator('.msg-ai .engine-card')).toBeVisible();
			expect(await axe(page)).toEqual([]);
		});
	}
});

test.describe('what Windows asks to open', () => {
	test('a new model file shows what it is, and adds it only when asked', async ({ page }) => {
		await openFromWindows(page, file());
		await expect(sheet(page)).toBeVisible();
		await expect(page).toHaveURL(/#\/models$/);
		await expect(sheet(page)).toContainText('Test 4B');
		await expect(sheet(page)).toContainText('2.5GB');
		await expect(sheet(page)).toContainText(PATH);
		await expect(sheet(page)).toContainText('המודל עוד לא נמצא בספרייה.');
		expect(await axe(page)).toEqual([]);
		const before = ((await (await page.request.get('/api/library')).json()) as { models: { path: string }[] }).models;
		expect(before.some((model) => model.path === PATH)).toBe(false);
		await sheet(page).getByRole('button', { name: 'הוספה לספרייה' }).click();
		await expect(sheet(page)).toBeHidden();
		await expect(page).toHaveURL(/#\/models\/.+/);
		await expect(said(page)).toContainText('נוסף לספרייה');
	});

	test('a new model file can start a chat at once', async ({ page }) => {
		await openFromWindows(page, file());
		const load = page.waitForRequest((request) => new URL(request.url()).pathname === '/models/load');
		await sheet(page).getByRole('button', { name: 'הוספה ופתיחת שיחה' }).click();
		await load;
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(page.locator('.chat-head .model-chip')).toContainText('Test-4B');
	});

	test('a file of the library opens its model', async ({ page }) => {
		await openFromWindows(page, file({ known: QWEN }));
		await expect(sheet(page)).toContainText('המודל כבר נמצא בספרייה.');
		await expect(sheet(page).getByRole('button', { name: 'הוספה לספרייה' })).toHaveCount(0);
		await sheet(page).getByRole('button', { name: 'לעמוד המודל' }).click();
		await expect(page).toHaveURL(new RegExp(`#/models/${QWEN}$`));
	});

	for (const [problem, text] of [['missing', 'הקובץ לא נמצא.'], ['projector', 'זה רכיב ראייה (mmproj) ולא מודל.'], ['unreadable', 'אי אפשר לקרוא את הקובץ כמודל.']] as const) {
		test(`a file with a problem says why: ${problem}`, async ({ page }) => {
			await openFromWindows(page, file({ problem, model: undefined }));
			await expect(sheet(page)).toContainText(text);
			await expect(sheet(page).locator('.window-foot button')).toHaveCount(1);
			expect(await axe(page)).toEqual([]);
		});
	}

	test('the first-run wizard does not cover the file', async ({ page }) => {
		await openFromWindows(page, file(), { library: { models: [], revision: 2, catalog_revision: 1 } }, 'new');
		await expect(sheet(page)).toBeVisible();
		await expect(page.locator('[data-onboarding]')).toHaveCount(0);
	});

	test('a model of the taskbar menu starts a new chat and loads', async ({ page }) => {
		const load = page.waitForRequest((request) => new URL(request.url()).pathname === '/models/load');
		await openFromWindows(page, { kind: 'model', id: QWEN, known: true });
		expect(((await load).postDataJSON() as { model: string }).model).toBe(QWEN);
		await expect(page).toHaveURL(/#\/chat$/);
	});

	test('a model that is gone says so', async ({ page }) => {
		await openFromWindows(page, { kind: 'model', id: 'gone', known: false });
		await expect(toast(page)).toContainText('המודל הזה כבר לא זמין בספרייה.');
		await expect(page).toHaveURL(/#\/models$/);
	});

	test('a file that the Explorer menu added opens its page, and a file that was not added says why', async ({ page }) => {
		await openFromWindows(page, { kind: 'added', path: PATH, filename: 'x.gguf', problem: null, id: QWEN });
		await expect(page).toHaveURL(new RegExp(`#/models/${QWEN}$`));
		await expect(toast(page)).toContainText('נוסף לספרייה.');
		await openFromWindows(page, { kind: 'added', path: PATH, filename: 'mmproj-x.gguf', problem: 'projector' });
		await expect(toast(page)).toContainText('mmproj-x.gguf');
		await expect(toast(page)).toContainText('רכיב ראייה');
	});

	test('a request opens once: a reload goes to the chat', async ({ page }) => {
		const token = await openFromWindows(page, file());
		await expect(sheet(page)).toBeVisible();
		await page.goto('about:blank');
		await page.goto(`/#/open/${token}`);
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(sheet(page)).toHaveCount(0);
		await expect(toast(page)).toHaveCount(0);
	});
});

test.describe('the settings', () => {
	const saved = async (page: Page) => (await (await page.request.get('/api/application')).json()) as Record<string, unknown>;

	test('turn the notifications off, and change or turn off the shortcut', async ({ page }) => {
		await openApp(page, 'settings/general');
		await page.getByRole('switch', { name: 'התראות של Windows' }).uncheck();
		await expect.poll(async () => (await saved(page)).notifications).toBe(false);
		const keys = page.getByRole('combobox', { name: 'שאלה מהירה' });
		await expect(keys).toHaveValue('Ctrl+Shift+Space');
		await keys.selectOption('Ctrl+Alt+Q');
		await expect(page.locator('[data-panel="general"]')).toContainText('תוכנה אחרת כבר משתמשת בקיצור הזה');
		expect(await axe(page)).toEqual([]);
		await keys.selectOption('Ctrl+Alt+S');
		await expect(page.locator('[data-panel="general"]')).not.toContainText('תוכנה אחרת כבר משתמשת');
		await keys.selectOption('');
		await expect.poll(async () => (await saved(page)).quick_ask_keys).toBe('');
		await page.locator('.snav-item', { hasText: 'קיצורי מקלדת' }).click();
		await expect(page.locator('.krow').filter({ hasText: 'שאלה מהירה' })).toContainText('כבוי');
	});

	test('a shortcut that is not in the list stays chosen', async ({ page }) => {
		await openApp(page, 'settings/general');
		const now = await saved(page);
		await page.request.post('/api/test/live', { data: { application: { ...now, quick_ask_keys: 'Ctrl+Alt+J', revision: Number(now.revision) + 1 } } });
		await expect(page.getByRole('combobox', { name: 'שאלה מהירה' })).toHaveValue('Ctrl+Alt+J');
	});
});
