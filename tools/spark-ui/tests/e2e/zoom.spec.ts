// Wave UI-8: the window at 200% zoom (WCAG 1.4.4 and 1.4.10). A 1440 x 900 window at 200% is 720 x 450 points, and the
// smallest window Spark Edge allows (720 x 480) at 200% is about 640 x 360. Every screen and every window above the
// screens fit: nothing is cut at the edge of the window, and what does not fit scrolls inside its own part.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { axe, openApp } from './helpers';
import { busyEngine, screensAt, seedConversation, visit } from './screens';

const sizes = [
	{ width: 720, height: 450 },
	{ width: 640, height: 360 }
];

async function zoomed(browser: Browser, size: { width: number; height: number }): Promise<Page> {
	const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale: 'he-IL' });
	return context.newPage();
}

// Parts that reach past the window where no part of the app can scroll to them. From the part up to the page: a box
// that scrolls brings the part into its own place, and a box that cuts (a long name that ends with "...", the icons of
// an SVG) leaves only what is inside it. What is left must be inside the window, or on a page that scrolls.
async function cutParts(page: Page, scope = '.app'): Promise<string[]> {
	return page.evaluate((selector) => {
		const problems: string[] = [];
		const doc = document.scrollingElement ?? document.documentElement;
		if (doc.scrollWidth > doc.clientWidth + 1) problems.push(`the page is ${doc.scrollWidth} points wide in a window of ${doc.clientWidth}`);
		const pageScrolls = getComputedStyle(document.body).overflow === 'auto';
		for (const element of document.querySelectorAll<Element>(`${selector} *`)) {
			const first = element.getBoundingClientRect();
			if (first.width < 1 || first.height < 1) continue;
			let box = { left: first.left, top: first.top, right: first.right, bottom: first.bottom };
			const outX = () => box.right > innerWidth + 1 || box.left < -1;
			const outY = () => box.bottom > innerHeight + 1 || box.top < -1;
			for (let node = element.parentElement; node && node !== document.body && (outX() || outY()); node = node.parentElement) {
				const style = getComputedStyle(node);
				const own = node.getBoundingClientRect();
				const scrollsX = /auto|scroll/.test(style.overflowX);
				const scrollsY = /auto|scroll/.test(style.overflowY);
				const clipsX = /hidden|clip/.test(style.overflowX);
				const clipsY = /hidden|clip/.test(style.overflowY);
				// Scrolling this box brings the part into it; cutting keeps only what is inside it.
				if (scrollsX || clipsX) box = { ...box, left: Math.max(own.left, Math.min(box.left, own.right)), right: Math.min(own.right, Math.max(box.right, own.left)) };
				if (scrollsY || clipsY) box = { ...box, top: Math.max(own.top, Math.min(box.top, own.bottom)), bottom: Math.min(own.bottom, Math.max(box.bottom, own.top)) };
				if (scrollsX && box.right - box.left < 1) box = { ...box, left: own.left, right: own.left + 1 };
				if (scrollsY && box.bottom - box.top < 1) box = { ...box, top: own.top, bottom: own.top + 1 };
				if ((clipsX && box.right - box.left < 1) || (clipsY && box.bottom - box.top < 1)) box = { left: 0, top: 0, right: 0, bottom: 0 };
			}
			if (!(outX() || outY()) || pageScrolls) continue;
			if (problems.length < 12) problems.push(`${element.tagName.toLowerCase()}.${[...element.classList].filter((c) => !c.startsWith('svelte-')).join('.')} at ${Math.round(first.left)},${Math.round(first.top)} to ${Math.round(first.right)},${Math.round(first.bottom)}`);
		}
		return problems;
	}, scope);
}

for (const size of sizes) {
	test(`at 200% zoom in ${size.width} x ${size.height} points every screen fits and passes axe`, async ({ browser }) => {
		test.setTimeout(240_000);
		const page = await zoomed(browser, size);
		await openApp(page, 'chat', { level: 'developer', live: busyEngine() });
		const conversation = await seedConversation(page);
		const problems: string[] = [];
		for (const screen of screensAt('developer')) {
			await visit(page, screen, conversation);
			problems.push(...(await cutParts(page)).map((item) => `${screen.name}: ${item}`));
			problems.push(...(await axe(page)).map((item) => `${screen.name}: ${item}`));
		}
		expect(problems).toEqual([]);
		await page.context().close();
	});

	test(`at 200% zoom in ${size.width} x ${size.height} points the windows above the screens fit`, async ({ browser }) => {
		test.setTimeout(120_000);
		const page = await zoomed(browser, size);
		const problems: string[] = [];
		const check = async (name: string, dialog: string) => {
			await expect(page.locator(dialog).first()).toBeVisible();
			problems.push(...(await cutParts(page, dialog)).map((item) => `${name}: ${item}`));
			problems.push(...(await axe(page)).map((item) => `${name}: ${item}`));
		};

		// The first-run wizard.
		await openApp(page, 'chat', { onboarding: 'new', live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		await check('wizard', '[data-onboarding]');
		await page.getByRole('button', { name: 'דילוג על האשף' }).click();
		await expect(page.locator('[data-onboarding]')).toBeHidden();

		// The command palette.
		await openApp(page, 'chat', { level: 'developer', live: busyEngine() });
		await page.keyboard.press('Control+k');
		await check('palette', '[role="dialog"]');
		await page.keyboard.press('Escape');

		// A question before an action, and a sheet.
		await visit(page, { name: 'privacy', route: 'settings/privacy', min: 'basic', ready: (p) => p.locator('[data-panel="privacy"]') });
		await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
		await check('confirm', '[role="alertdialog"], [role="dialog"]');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'ייצוא', exact: true }).first().click();
		await check('export sheet', '[role="dialog"]');
		await page.keyboard.press('Escape');
		expect(problems).toEqual([]);
		await page.context().close();
	});
}
