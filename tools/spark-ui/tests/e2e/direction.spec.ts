// Wave UI-8: the direction of every screen in both languages. Hebrew runs right to left and English left to right:
// the rail stands at the start, titles start at the start, nothing keeps the other direction except code, paths and
// numbers marked for it, and the English window shows no Hebrew word.
import { expect, test } from '@playwright/test';
import { openApp } from './helpers';
import { busyEngine, screensAt, seedConversation, visit } from './screens';

for (const locale of ['he', 'en'] as const) {
	const dir = locale === 'he' ? 'rtl' : 'ltr';
	test(`every screen runs ${dir} in ${locale === 'he' ? 'Hebrew' : 'English'}`, async ({ page }) => {
		test.setTimeout(180_000);
		await openApp(page, 'chat', { level: 'developer', locale, live: busyEngine() });
		await expect(page.locator('html')).toHaveAttribute('dir', dir);
		await expect(page.locator('html')).toHaveAttribute('lang', locale === 'he' ? 'he-IL' : 'en-US');
		const conversation = await seedConversation(page);
		const problems: string[] = [];
		for (const screen of screensAt('developer')) {
			await visit(page, screen, conversation);
			const found = await page.evaluate(
				({ dir, english, gallery }) => {
					const problems: string[] = [];
					const width = innerWidth;
					const rail = document.querySelector('.rail')?.getBoundingClientRect();
					if (!rail) problems.push('no rail');
					else if (dir === 'rtl' ? Math.abs(rail.right - width) > 1 : Math.abs(rail.left) > 1) problems.push(`the rail is not at the start: ${Math.round(rail.left)} to ${Math.round(rail.right)}`);
					// The title of the screen starts at the start of its column.
					const title = [...document.querySelectorAll('main h1')].find((node) => node.checkVisibility());
					const column = title?.parentElement?.getBoundingClientRect();
					if (title && column) {
						const range = document.createRange();
						range.selectNodeContents(title);
						const text = range.getBoundingClientRect();
						const fromStart = dir === 'rtl' ? column.right - text.right : text.left - column.left;
						const fromEnd = dir === 'rtl' ? text.left - column.left : column.right - text.right;
						if (fromStart > fromEnd) problems.push(`the title "${title.textContent?.trim()}" is not at the start`);
					}
					// Parts in the other direction: only code, paths, keys, numbers and parts marked for it.
					const other = dir === 'rtl' ? 'ltr' : 'rtl';
					const allowed = 'pre, code, kbd, .ltr, [dir], .codeblock, .mermaid-block, .mono, input, textarea, .logview, svg, [data-frame], .md';
					for (const element of document.querySelectorAll<HTMLElement>('.app *')) {
						if (getComputedStyle(element).direction !== other || element.closest(allowed)) continue;
						const parent = element.parentElement;
						if (parent && getComputedStyle(parent).direction === other) continue;
						if (problems.length < 10) problems.push(`${element.tagName.toLowerCase()}.${[...element.classList].filter((c) => !c.startsWith('svelte-')).join('.')} runs ${other}`);
					}
					// The English window has no Hebrew word, but the name of the Hebrew language in its own letters.
					if (english && !gallery) {
						const words = (document.querySelector('.app') as HTMLElement | null)?.innerText.match(/[֐-׿]+/g) ?? [];
						const hebrew = words.filter((word) => word !== 'עברית');
						if (hebrew.length > 0) problems.push(`Hebrew words in English: ${[...new Set(hebrew)].slice(0, 8).join(' ')}`);
					}
					return problems;
				},
				{ dir, english: locale === 'en', gallery: screen.name === 'gallery' }
			);
			problems.push(...found.map((item) => `${screen.name}: ${item}`));
		}
		// An English answer runs left to right in both windows: each paragraph takes its direction from its own words.
		await visit(page, screensAt('developer').find((screen) => screen.name === 'conversation')!, conversation);
		await expect(page.locator('.msg-ai .md p').first()).toHaveCSS('direction', 'ltr');
		await expect(page.locator('.msg-ai .md table').first()).toHaveCSS('direction', 'ltr');
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('dialog')).toBeVisible();
		await expect(page.locator('.overlay')).toHaveAttribute('dir', dir);
		expect(problems).toEqual([]);
	});
}
