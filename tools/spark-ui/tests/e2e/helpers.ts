import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

export type Level = 'basic' | 'advanced' | 'developer';

// Opens the gallery with the chosen display settings already stored, as a returning user would have them.
export async function openGallery(page: Page, options: { level?: Level; theme?: 'light' | 'dark' | 'system'; locale?: 'he' | 'en' } = {}): Promise<void> {
	await page.request.post('/api/test/reset');
	if (options.locale && options.locale !== 'he') await page.request.post('/api/application', { data: { locale: options.locale, revision: 1 } });
	const stored = { theme: options.theme ?? 'light', level: options.level ?? 'basic', locale: options.locale ?? 'he' };
	// Seed once per tab, so a reload keeps what the test chose in the page.
	await page.addInitScript((value) => {
		if (sessionStorage.getItem('spark-ui.seeded')) return;
		sessionStorage.setItem('spark-ui.seeded', '1');
		localStorage.setItem('spark-ui.preferences', value);
	}, JSON.stringify(stored));
	await page.goto('/next/');
	await expect(page).toHaveURL(/#\/gallery$/);
	await expect(page.locator('h1')).toBeVisible();
	await page.waitForFunction(() => document.querySelectorAll('[data-frame]').length >= 44);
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

// Runs axe for WCAG 2.2 A and AA. Returns the violations in a short, readable form.
export async function axe(page: Page): Promise<string[]> {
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
