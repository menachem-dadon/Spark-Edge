import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Locator, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

export type Level = 'basic' | 'advanced' | 'developer';

export interface OpenOptions {
	level?: Level;
	theme?: 'light' | 'dark' | 'system';
	locale?: 'he' | 'en';
	// Topics of the live state to set before the page opens, such as {status: {...}}.
	live?: Record<string, unknown>;
	// "new": the first-run wizard never ran, so it opens by itself on an empty library. Else it is done, as for a returning user.
	onboarding?: 'done' | 'new';
	// The settings of the conversation are open beside it, as a user who opened them once has them. Null: nobody opened them yet.
	inspector?: boolean | null;
}

// Opens a screen of the app with the chosen display settings already stored in the manager, as a returning user would have them.
export async function openApp(page: Page, route: string, options: OpenOptions = {}): Promise<void> {
	await page.request.post('/api/test/reset');
	if (options.locale && options.locale !== 'he') await page.request.post('/api/application', { data: { locale: options.locale, revision: 1 } });
	const values = { theme: options.theme ?? 'light', level: options.level ?? 'basic', ...(options.inspector === null ? {} : { inspectorOpen: options.inspector ?? true }) };
	await page.request.post('/api/ui-preferences', { data: { values: { ...values, onboarding: options.onboarding === 'new' ? null : 'done' } } });
	if (options.live) await page.request.post('/api/test/live', { data: options.live });
	// The browser copy paints the first frame. Seed it once per tab, so a reload keeps what the test chose in the page.
	await page.addInitScript((value) => {
		if (sessionStorage.getItem('spark-ui.seeded')) return;
		sessionStorage.setItem('spark-ui.seeded', '1');
		localStorage.setItem('spark-ui.preferences', value);
	}, JSON.stringify({ ...values, locale: options.locale ?? 'he' }));
	await page.goto(`/#/${route}`);
	await expect(page.locator('h1:visible')).toBeVisible();
	// The live stream is open: the engine strip shows the state of Spark Edge.
	await expect(page.locator('.engine-strip')).not.toHaveAttribute('data-state', 'offline');
}

// The thinking opens while it is written, as for a reader who chose so. By itself it is one line in its button.
export async function wholeThinking(page: Page): Promise<void> {
	await page.request.post('/api/ui-preferences', { data: { values: { chat: { thinkingView: 'full' } } } });
	await page.reload();
	await expect(page.locator('[data-composer]')).toBeVisible();
}

// What only a screen reader hears, for a result that the screen shows by itself.
export const said = (page: Page) => page.locator('[data-said]');

// Moves to another address as a link in the app does. A hash set by hand makes the SvelteKit hash router load the page
// again, so the link is clicked inside the app, where the router takes it.
export async function go(page: Page, route: string): Promise<void> {
	await page.evaluate((href) => {
		const link = document.createElement('a');
		link.href = href;
		document.querySelector('.app')?.append(link);
		link.click();
		link.remove();
	}, `#/${route}`);
}

// Opens the component gallery.
export async function openGallery(page: Page, options: Omit<OpenOptions, 'live'> = {}): Promise<void> {
	await openApp(page, 'gallery', options);
	await expect(page).toHaveURL(/#\/gallery$/);
	await page.waitForFunction(() => document.querySelectorAll('[data-frame]').length >= 44);
}

// Sets topics of the live state and pushes them to the open page.
export async function pushLive(page: Page, topics: Record<string, unknown>): Promise<void> {
	await page.request.post('/api/test/live', { data: topics });
}

// The settings of a model that fold at the end of its page.
export async function moreSettings(page: Page): Promise<void> {
	const button = page.locator('[data-folded="model-page"] h3 button').first();
	await expect(button).toBeVisible();
	if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
}

export function frame(page: Page, section: string, id: 'light-he' | 'light-en' | 'dark-he' | 'dark-en') {
	return page.locator(`#${section} [data-frame="${id}"]`);
}

export interface AxeViolation {
	id: string;
	impact: string | null;
	help: string;
	nodes: { target: string[]; failureSummary?: string }[];
}

// Waits for the end of every movement that has one.
export async function rest(page: Page): Promise<void> {
	await expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running' && Number(animation.effect?.getComputedTiming().endTime) < Infinity).length)).toBe(0);
}

// Runs axe for WCAG 2.2 A and AA. Returns the violations in a short, readable form.
export async function axe(page: Page): Promise<string[]> {
	// What still fades in or out has pale words for a moment.
	await expect(page.locator('[data-moving]')).toHaveCount(0);
	// The tip of a button comes half a second after the pointer or the focus, so it is waited for here.
	if (await page.evaluate(() => document.querySelector('[data-tip]:hover, [data-tip]:focus-visible') !== null)) await page.waitForTimeout(700);
	await rest(page);
	await page.evaluate(axeSource);
	const violations = await page.evaluate(async () => {
		const result = await (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: AxeViolation[] }> } }).axe.run(document, {
			runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
			resultTypes: ['violations']
		});
		return result.violations;
	});
	return violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${n.target.join(' ')} - ${n.failureSummary ?? v.help}`));
}

// Chooses in a list that is too long to read through, which opens with a search (PickList.svelte).
export async function pick(field: Locator, name: string): Promise<void> {
	await field.click();
	const list = field.page().getByRole('listbox');
	await list.getByRole('option', { name, exact: true }).click();
	await expect(list).toBeHidden();
	await expect(field).toHaveText(name);
}
