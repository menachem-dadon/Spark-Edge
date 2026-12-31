// The app frame of wave UI-2: navigation rail, title bar, command palette, shortcuts, engine strip and connection states.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, said, type Level } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

const rail = (page: Page) => page.getByRole('navigation', { name: 'ניווט ראשי' });
const palette = (page: Page) => page.getByRole('dialog', { name: 'חיפוש ופקודות' });
const strip = (page: Page) => page.locator('.engine-strip');

async function managerState(page: Page): Promise<{ locale: string; ui: Record<string, unknown>; streams: number }> {
	return (await page.request.get('/api/test/state')).json();
}

// The live state of a model that is loaded and pages experts from the drive.
function loadedMoe(extra: { generating?: boolean; tokensPerSecond?: number } = {}) {
	return {
		models: {
			data: [
				{ id: 'qwen3-30b-a3b', status: { value: 'loaded' }, sparkmoe: { favorite: true, is_default: true, last_loaded: true } },
				{ id: 'gemma-3-12b', status: { value: 'unloaded' } }
			],
			stale: false
		},
		metrics: {
			models: {
				'qwen3-30b-a3b': {
					generating: extra.generating ?? false,
					tokens_per_second: extra.tokensPerSecond ?? 3.1,
					prompt_tokens_per_second: 40,
					drive_bytes_per_second: 182 * MB,
					engine: true,
					paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 900, bytes_read: 1 }
				}
			},
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	};
}

test.describe('navigation rail', () => {
	test('shows the areas of the basic level and marks the current one', async ({ page }) => {
		await openApp(page, 'chat');
		const items = rail(page).getByRole('link');
		await expect(items).toHaveText(['שיחות', 'מודלים', 'סוכנים', 'הגדרות']);
		await expect(rail(page).getByRole('link', { name: 'שיחות' })).toHaveAttribute('aria-current', 'page');
		await rail(page).getByRole('link', { name: 'מודלים' }).click();
		await expect(page).toHaveURL(/#\/models$/);
		await expect(page.locator('h1:visible')).toHaveText('מודלים');
		await expect(rail(page).getByRole('link', { name: 'מודלים' })).toHaveAttribute('aria-current', 'page');
		await expect(rail(page).getByRole('link', { name: 'שיחות' })).not.toHaveAttribute('aria-current', 'page');
		// The page title names the screen. The bar of the window has only the mark of the app and the search.
		await expect(page).toHaveTitle('מודלים - Spark Edge');
		await expect(page.locator('.titlebar .brand-mark')).toBeVisible();
		await expect(page.locator('.titlebar')).toHaveText('חיפוש ופקודות');
	});

	test('adds tools, server and activity from the advanced level, live from another window', async ({ page }) => {
		await openApp(page, 'chat');
		await expect(rail(page).getByRole('link')).toHaveCount(4);
		await pushLive(page, { ui: { revision: 9, values: { theme: 'light', level: 'advanced' } } });
		await expect(rail(page).getByRole('link')).toHaveText(['שיחות', 'מודלים', 'סוכנים', 'כלים', 'שרת', 'פעילות', 'הגדרות']);
	});

	test('a screen inside an area marks that area', async ({ page }) => {
		await openApp(page, 'discover');
		await expect(rail(page).getByRole('link', { name: 'מודלים' })).toHaveAttribute('aria-current', 'page');
		await page.goto('/#/settings/privacy');
		await expect(rail(page).getByRole('link', { name: 'הגדרות' })).toHaveAttribute('aria-current', 'page');
	});

	test('an unknown address shows a clear message', async ({ page }) => {
		await page.request.post('/api/test/reset');
		await page.goto('/#/no-such-screen');
		await expect(page.getByRole('heading', { name: 'המסך לא נמצא' })).toBeVisible();
		await page.getByRole('link', { name: 'חזרה לשיחות' }).click();
		await expect(page).toHaveURL(/#\/chat$/);
	});

	test('the English interface runs left to right', async ({ page }) => {
		await openApp(page, 'chat', { locale: 'en', level: 'advanced' });
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
		await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveText(['Chats', 'Models', 'Agents', 'Tools', 'Server', 'Activity', 'Settings']);
		await expect(page.getByRole('button', { name: 'Search and commands (Ctrl+K)' })).toBeVisible();
	});
});

test.describe('keyboard shortcuts', () => {
	test('Alt and a number open the area in that place of the rail and focus it', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		await page.keyboard.press('Alt+5');
		await expect(page).toHaveURL(/#\/server$/);
		await expect(rail(page).getByRole('link', { name: 'שרת' })).toBeFocused();
		await page.keyboard.press('Alt+2');
		await expect(page).toHaveURL(/#\/models$/);
	});

	test('Alt numbers follow the rail of the basic level', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Alt+4');
		await expect(page).toHaveURL(/#\/settings$/);
		// The rail has four places, so Alt+5 does nothing.
		await page.keyboard.press('Alt+5');
		await expect(page).toHaveURL(/#\/settings$/);
	});

	test('Ctrl+N starts a chat and Ctrl+comma opens the settings', async ({ page }) => {
		await openApp(page, 'models');
		await page.keyboard.press('Control+Comma');
		await expect(page).toHaveURL(/#\/settings$/);
		await page.keyboard.press('Control+n');
		await expect(page).toHaveURL(/#\/chat$/);
	});
});

test.describe('command palette', () => {
	test('Ctrl+K opens it with the search focused, and closes it again', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toBeFocused();
		await page.keyboard.press('Control+k');
		await expect(palette(page)).toHaveCount(0);
	});

	test('the title bar button opens it, and Escape returns focus to the button', async ({ page }) => {
		await openApp(page, 'chat');
		const trigger = page.getByRole('button', { name: 'חיפוש ופקודות (Ctrl+K)' });
		await trigger.click();
		await expect(palette(page)).toBeVisible();
		await expect(trigger).toHaveAttribute('aria-expanded', 'true');
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);
		await expect(trigger).toBeFocused();
	});

	test('arrows move the choice and Enter runs it', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		const input = page.getByRole('combobox', { name: 'חיפוש ופקודות' });
		const options = page.getByRole('option');
		await expect(options.first()).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('ArrowDown');
		await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
		await expect(input).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id')) ?? '');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowUp');
		await expect(options.first()).toHaveAttribute('aria-selected', 'true');
		await input.fill('הוספת שרת');
		await expect(options).toHaveCount(1);
		await page.keyboard.press('Enter');
		await expect(palette(page)).toHaveCount(0);
		// Adding a server opens the tab of the MCP servers (the built-in tools open first in the tools screen).
		await expect(page).toHaveURL(/#\/tools\/servers$/);
	});

	test('Tab moves over the choice of where to look to the list, which answers the same keys', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.locator('.pal-input .seg :focus')).toHaveCount(1);
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		const list = page.getByRole('listbox', { name: 'תוצאות' });
		await expect(list).toBeFocused();
		await page.keyboard.press('ArrowDown');
		const second = page.getByRole('option').nth(1);
		await expect(second).toHaveAttribute('aria-selected', 'true');
		await expect(list).toHaveAttribute('aria-activedescendant', (await second.getAttribute('id')) ?? '');
		// The second command connects an agent.
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/#\/agents$/);
	});

	test('the words right after Ctrl+K go to the search and not to the message', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await page.keyboard.type('codex');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveValue('codex');
		await expect(page.locator('[data-composer]')).toHaveValue('');
	});

	test('the first Ctrl+K keeps the words while the search window still loads, and Enter sends no message', async ({ page }) => {
		await page.route(/\.js$/, async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			if (body.includes('pal-list')) await new Promise((next) => setTimeout(next, 800));
			await route.fulfill({ response, body });
		});
		await openApp(page, 'chat');
		const composer = page.locator('[data-composer]');
		await composer.fill('half a message');
		await page.keyboard.press('Control+k');
		await page.keyboard.type('codexx');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Enter');
		await expect(page.locator('.palette')).toHaveCount(0);
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveValue('codex');
		await page.keyboard.type(' a');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveValue('codex a');
		await page.keyboard.press('Escape');
		await expect(composer).toBeFocused();
		await expect(composer).toHaveValue('half a message');
		await expect(page.locator('.msg-user')).toHaveCount(0);
		// Closed before it came: nothing opens later, and the next opening starts empty.
		await page.reload();
		await expect(page.locator('h1:visible')).toBeVisible();
		await page.keyboard.press('Control+k');
		await page.keyboard.type('abc');
		await page.keyboard.press('Escape');
		await page.waitForTimeout(1000);
		await expect(page.locator('.palette')).toHaveCount(0);
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveValue('');
		// The keys of a Hebrew keyboard. The test tool itself puts such letters in the page without a key.
		await page.reload();
		await expect(page.locator('h1:visible')).toBeVisible();
		await composer.focus();
		await page.keyboard.press('Control+k');
		const keys = await page.context().newCDPSession(page);
		for (const [key, code, windowsVirtualKeyCode] of [['ש', 'KeyA', 65], ['ל', 'KeyK', 75], ['ו', 'KeyU', 85], ['ם', 'KeyO', 79]] as const) {
			await keys.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, text: key, unmodifiedText: key });
			await keys.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
		}
		await expect(page.locator('.palette')).toHaveCount(0);
		await expect(page.getByRole('combobox', { name: 'חיפוש ופקודות' })).toHaveValue('שלום');
		// The page can still load parts of the app ahead, and they must not fail when it closes.
		await page.unrouteAll({ behavior: 'ignoreErrors' });
	});

	test('search finds commands by name and by hint, and says when nothing matches', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		const input = page.getByRole('combobox', { name: 'חיפוש ופקודות' });
		await input.fill('codex');
		await expect(page.getByRole('option')).toHaveText([/חיבור סוכן/]);
		await expect(page.getByText('תוצאה אחת')).toBeAttached();
		await input.fill('zzzz');
		await expect(page.getByRole('option')).toHaveCount(0);
		await expect(page.getByText('לא נמצאו תוצאות')).toBeVisible();
	});

	test('the theme command saves the theme in Spark Edge', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('כהה');
		await page.keyboard.press('Enter');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await expect.poll(async () => (await managerState(page)).ui.theme).toBe('dark');
	});

	test('restarts the model server, and waits for the requests that are still running', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('הפעלה מחדש');
		await page.keyboard.press('Enter');
		await expect(page.locator('.toast')).toContainText('שרת המודלים מופעל מחדש.');
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
		await page.request.post('/api/test/busy', { data: { busy: true } });
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('הפעלה מחדש');
		await page.keyboard.press('Enter');
		await expect(strip(page)).toHaveAttribute('data-state', 'draining');
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText('מחכה לסיום של בקשה אחת');
		await strip(page).getByRole('button', { name: 'לעצור עכשיו' }).click();
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
		await expect(page.locator('.toast.error')).toHaveCount(0);
	});

	test('lists the models of the library with their state and opens one', async ({ page }) => {
		await openApp(page, 'chat', { live: loadedMoe() });
		await page.keyboard.press('Control+k');
		const models = page.getByRole('group', { name: 'מודלים' }).getByRole('option');
		// Only the loaded model has a state word (wave UI-8.4).
		await expect(models).toHaveText([/Qwen3 30B A3B.*טעון/, /^\s*Gemma 3 12B\s*$/, /הורדת מודל חדש/]);
		// A draft model is not offered as a model to open.
		await expect(page.getByRole('option', { name: /Qwen3 0\.6B/ })).toHaveCount(0);
		await models.first().click();
		await expect(page).toHaveURL(/#\/models\/qwen3-30b-a3b$/);
	});

	test('the go-to commands follow the level', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('group', { name: 'מעבר אל' }).getByRole('option')).toHaveText([/סוכנים.*Alt 3/]);
		await page.keyboard.press('Escape');
		await pushLive(page, { ui: { revision: 9, values: { theme: 'light', level: 'developer' } } });
		await expect(rail(page).getByRole('link')).toHaveCount(7);
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('group', { name: 'מעבר אל' }).getByRole('option')).toHaveText([/סוכנים.*Alt 3/, /כלים ו-MCP.*Alt 4/, /שרת ו-API.*Alt 5/, /פעילות.*Alt 6/, /יומנים/, /גלריית רכיבים/]);
	});
});

test.describe('engine strip', () => {
	test('shows that no model is loaded, and the memory of the computer at the advanced level', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText('אין מודל טעון');
		await expect(strip(page).locator('[data-strip="memory"]')).toHaveText('זיכרון 6.4 מתוך 16GB');
		// The numbers of a model keep their places, and show nothing until it works (wave UI-19).
		for (const name of ['tier', 'speed', 'drive', 'time']) {
			await expect(strip(page).locator(`[data-strip="${name}"]`)).toHaveText('');
			await expect(strip(page).locator(`[data-strip="${name}"]`)).toHaveCSS('opacity', '0');
			await expect(strip(page).locator(`[data-strip="${name}"]`)).toHaveAttribute('aria-hidden', 'true');
		}
	});

	test('shows the loaded model and how it runs, and its speed and the drive reads only while it writes', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced', live: loadedMoe() });
		await expect(strip(page)).toHaveAttribute('data-state', 'loaded');
		// The dot says "loaded" to the eye, and the word is for a screen reader (wave UI-19).
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText(/Qwen3 30B A3B\s*טעון/);
		await expect(strip(page).locator('[data-strip="state"] .text')).toHaveClass(/sr-only/);
		await expect(strip(page).locator('[data-strip="tier"]')).toHaveText('דרך SSD');
		for (const name of ['speed', 'drive']) await expect(strip(page).locator(`[data-strip="${name}"]`)).toHaveAttribute('aria-hidden', 'true');
		await pushLive(page, { metrics: loadedMoe({ generating: true }).metrics });
		await expect(strip(page).locator('[data-strip="speed"]')).toHaveText('3.1 טוקנים/שנ׳');
		await expect(strip(page).locator('[data-strip="drive"]')).toHaveText('182MB/s מהכונן');
		await expect(strip(page).locator('[data-strip="memory"]')).toHaveText('זיכרון 11.2 מתוך 16GB');
		await expect(strip(page).getByRole('progressbar')).toHaveCount(0);
		// No link to Activity in the strip: the rail has one (wave UI-8.2, note 58).
		await expect(strip(page).getByRole('link', { name: 'פעילות' })).toHaveCount(0);
	});

	test('the basic level hides the drive reads, and always shows the memory (wave UI-19)', async ({ page }) => {
		await openApp(page, 'chat', { live: loadedMoe({ generating: true }) });
		await expect(strip(page).locator('[data-strip="speed"]')).toHaveText('3.1 טוקנים/שנ׳');
		await expect(strip(page).locator('[data-strip="memory"]')).toHaveText('זיכרון 11.2 מתוך 16GB');
		await expect(strip(page).locator('[data-strip="drive"]')).toHaveCount(0);
		await expect(strip(page).getByRole('link', { name: 'פעילות' })).toHaveCount(0);
	});

	test('while the model writes, nothing runs across the strip: the state and the speed say it (wave UI-8.2)', async ({ page }) => {
		await openApp(page, 'chat', { live: loadedMoe() });
		await pushLive(page, { metrics: loadedMoe({ generating: true, tokensPerSecond: 3 }).metrics });
		await expect(strip(page)).toHaveAttribute('data-state', 'generating');
		await expect(strip(page).locator('[data-strip="state"]')).toContainText('מייצר');
		await expect(strip(page).locator('[data-strip="speed"]')).toHaveText('3 טוקנים/שנ׳');
		await expect(strip(page).getByRole('progressbar')).toHaveCount(0);
		await expect(page.locator('.spark-line')).toHaveCount(0);
	});

	test('shows the load progress as a thin bar of one color, with the percent (wave UI-8.2)', async ({ page }) => {
		await openApp(page, 'chat');
		await pushLive(page, { models: { data: [{ id: 'gemma-3-12b', status: { value: 'loading', progress: { stages: ['text_model'], current: 'text_model', value: 0.42 } } }], stale: false } });
		await expect(strip(page)).toHaveAttribute('data-state', 'loading');
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText(/Gemma 3 12B\s*טוען 42%/);
		const bar = strip(page).getByRole('progressbar');
		await expect(bar).toHaveAttribute('aria-valuenow', '42');
		const fill = bar.locator('i');
		// The part of the bar that the fill covers: it is as long as the bar, and slides in from its start.
		await expect
			.poll(async () =>
				fill.evaluate((element) => {
					const [full, whole] = [element.getBoundingClientRect(), element.parentElement!.getBoundingClientRect()];
					return Math.round(((Math.min(full.right, whole.right) - Math.max(full.left, whole.left)) / whole.width) * 100);
				})
			)
			.toBe(42);
		// One color, not a gradient, and no animation that runs.
		await expect(fill).toHaveCSS('background-image', 'none');
		await expect(fill).toHaveCSS('animation-name', 'none');
		expect(await bar.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(3);
		await pushLive(page, { models: { data: [{ id: 'gemma-3-12b', status: { value: 'loaded' } }], stale: false } });
		await expect(strip(page).getByRole('progressbar')).toHaveCount(0);
	});

	test('a stopped model server can be started from the strip', async ({ page }) => {
		await openApp(page, 'chat', { live: { status: { running: false, server_ready: false, phase: 'stopped', port: 8080, manager_port: 4179, revision: 1, pending: false, active_requests: 0, engine: 'cpu', last_error: '', configuration_warning: '' } } });
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText('שרת המודלים כבוי');
		await strip(page).getByRole('button', { name: 'הפעלה' }).click();
		await expect(said(page)).toContainText('שרת המודלים מתחיל. זה לוקח כמה שניות.');
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
	});
});

test.describe('a model server that crashed', () => {
	const status = (phase: string, crashes: number) => ({ running: false, server_ready: false, phase, port: 8080, manager_port: 4179, revision: 1, pending: false, active_requests: 0, engine: 'cpu', last_error: '', configuration_warning: '', crash_count: crashes });

	test('says that it comes back, and after three crashes that it waits for the user', async ({ page }) => {
		await openApp(page, 'chat', { live: { status: status('backoff', 1) } });
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText('שרת המודלים קרס, ועולה שוב מעצמו');
		await expect(strip(page).getByRole('button', { name: 'הפעלה' })).toHaveCount(0);
		await pushLive(page, { status: status('safe_mode', 3) });
		await expect(strip(page).locator('[data-strip="state"]')).toHaveText('שרת המודלים קרס כמה פעמים ומחכה להפעלה');
		await expect(strip(page).getByRole('link', { name: 'פרטים' })).toHaveAttribute('href', '#/server');
		expect(await axe(page)).toEqual([]);
		await strip(page).getByRole('button', { name: 'הפעלה' }).click();
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
	});
});

test.describe('connection to Spark Edge', () => {
	test('a broken stream comes back by itself', async ({ page }) => {
		await openApp(page, 'chat');
		await page.request.post('/api/test/drop');
		await expect(page.getByRole('status').filter({ hasText: 'מתחבר מחדש' })).toBeVisible();
		// The manager sent "retry: 2000", so the browser connects again after two seconds.
		await expect(page.getByRole('status').filter({ hasText: 'מתחבר מחדש' })).toHaveCount(0, { timeout: 10_000 });
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
	});

	test('when Spark Edge does not answer, the window says so and connects again on request', async ({ page }) => {
		await openApp(page, 'chat');
		await page.request.post('/api/test/refuse', { data: { refuse: true } });
		const alert = page.getByRole('alert');
		await expect(alert).toContainText('Spark Edge לא עונה', { timeout: 10_000 });
		await expect(strip(page)).toHaveAttribute('data-state', 'offline');
		expect(await axe(page)).toEqual([]);
		// The window also tries by itself, so the press comes at once after Spark Edge answers again.
		await alert.getByRole('button', { name: 'ניסיון עכשיו' }).evaluate(async (button: HTMLElement) => {
			await fetch('/api/test/refuse', { method: 'POST', body: JSON.stringify({ refuse: false }) });
			button.click();
		});
		await expect(alert).toHaveCount(0);
		await expect(strip(page)).toHaveAttribute('data-state', 'idle');
	});

	test('closing the window closes its stream', async ({ page, context }) => {
		await openApp(page, 'chat');
		await expect.poll(async () => (await managerState(page)).streams).toBe(1);
		const second = await context.newPage();
		await second.goto('/#/chat');
		await expect.poll(async () => (await managerState(page)).streams).toBe(2);
		await second.close();
		await expect.poll(async () => (await managerState(page)).streams).toBe(1);
	});
});

test.describe('accessibility (axe, WCAG 2.2 AA)', () => {
	const routes = ['chat', 'models', 'agents', 'tools', 'server', 'activity', 'settings'];
	for (const theme of ['light', 'dark'] as const) {
		test(`every area at the advanced level, ${theme} theme`, async ({ page }) => {
			await openApp(page, 'chat', { level: 'advanced', theme, live: loadedMoe({ generating: true }) });
			for (const route of routes) {
				// A click, as a person moves: a new address typed in the test can reload the page while axe runs.
				await page.locator(`.rail [data-area="${route}"]`).click();
				await expect(page.locator(`.rail [data-area="${route}"]`)).toHaveAttribute('aria-current', 'page');
				// The mark goes ahead of the screen, so the test waits for the screen as well, and for the first picture of its fade.
				await expect(page).toHaveURL(new RegExp(`#/${route}`));
				await page.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));
				const problems = await axe(page);
				expect(problems, route).toEqual([]);
			}
		});

		test(`the command palette, ${theme} theme`, async ({ page }) => {
			await openApp(page, 'chat', { level: 'developer', theme, live: loadedMoe() });
			await page.keyboard.press('Control+k');
			await expect(palette(page)).toBeVisible();
			expect(await axe(page)).toEqual([]);
		});
	}

	for (const level of ['basic', 'developer'] as Level[]) {
		test(`the shell at the ${level} level in English`, async ({ page }) => {
			await openApp(page, 'models', { level, locale: 'en' });
			expect(await axe(page)).toEqual([]);
		});
	}
});

test('shows no errors in the console', async ({ page }) => {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	page.on('pageerror', (error) => errors.push(error.message));
	await openApp(page, 'chat', { level: 'advanced', live: loadedMoe() });
	for (const route of ['models', 'agents', 'tools', 'server', 'activity', 'settings', 'gallery']) {
		await go(page, route);
		await expect(page.locator('main h1:visible').first()).toBeVisible();
	}
	await page.keyboard.press('Control+k');
	await page.keyboard.press('Escape');
	expect(errors).toEqual([]);
});
