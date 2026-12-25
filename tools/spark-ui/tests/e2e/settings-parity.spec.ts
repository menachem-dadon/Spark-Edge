// Wave UI-7 next to the approved prototype: the topics General, Appearance, Engine and hardware, Keyboard and About,
// and the first-run wizard. Each case reads the same element in both pages and compares the computed styles.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { openApp } from './helpers';

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-family', 'font-size', 'font-weight'];
const S = '#screen-settings';
const still = '*, *::before, *::after { animation: none !important; transition: none !important; }';

const generalCases: FrameCase[] = [
	{ name: 'title', theirs: `${S} [data-panel="general"] h2`, ours: '[data-panel="general"] h2', props: [...text, 'line-height', 'margin-top', 'margin-bottom'] },
	{ name: 'group title', theirs: `${S} [data-panel="general"] .sgroup-title`, ours: '[data-panel="general"] .sgroup-title', props: [...text, 'margin-top', 'margin-bottom'] },
	{ name: 'row', theirs: `${S} [data-panel="general"] .srow`, ours: '[data-panel="general"] .srow', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'min-height', 'grid-template-columns'] },
	{ name: 'language', theirs: `${S} [data-panel="general"] select.field`, ours: '[data-panel="general"] select.field', props: ['height', ...box, ...paint, 'font-size'] },
	{ name: 'level', theirs: `${S} [data-panel="general"] .seg`, ours: '[data-panel="general"] .seg', props: ['display', ...box, 'background-color', 'column-gap'] },
	{ name: 'level chosen', theirs: `${S} [data-panel="general"] .seg button[aria-pressed="true"]`, ours: '[data-panel="general"] .seg button[aria-pressed="true"]', props: ['height', ...box, ...paint, ...text, 'box-shadow'] },
	{ name: 'switch', theirs: `${S} [data-panel="general"] .switch .track`, ours: '[data-panel="general"] .switch .track', props: ['width', 'height', 'border-top-left-radius', 'background-color'] },
	{ name: 'show again', theirs: `${S} [data-panel="general"] .srow-ctrl .btn`, ours: '[data-panel="general"] .srow-ctrl .btn', props: ['height', ...box, ...paint, ...text] }
];

const appearanceCases: FrameCase[] = [
	{ name: 'theme', theirs: `${S} [data-panel="appearance"] #themeSeg`, ours: '[data-panel="appearance"] .seg', props: ['display', ...box, 'background-color', 'column-gap'] },
	{ name: 'text size', theirs: `${S} [data-panel="appearance"] .range-wrap`, ours: '[data-panel="appearance"] .range-wrap', props: ['display', 'width', 'row-gap'] },
	{ name: 'text size value', theirs: `${S} [data-panel="appearance"] .range-row output`, ours: '[data-panel="appearance"] .range-row output', props: [...text, 'color'] },
	{ name: 'names', theirs: `${S} [data-panel="appearance"] .check-grid`, ours: '[data-panel="appearance"] .check-grid', props: ['display', 'grid-template-columns', 'row-gap', 'column-gap'] },
	{ name: 'name choice', theirs: `${S} [data-panel="appearance"] .check-grid .check`, ours: '[data-panel="appearance"] .check-grid .check', props: ['display', 'align-items', 'column-gap', 'font-size', 'line-height'] },
	{ name: 'custom CSS', theirs: `${S} [data-panel="appearance"] textarea.field.mono`, ours: '[data-panel="appearance"] textarea.field.mono', props: ['font-family', 'font-size', ...box, 'background-color', 'direction'] },
	{ name: 'level badge', theirs: `${S} [data-panel="appearance"] .sgroup-title .badge-lvl`, ours: '[data-panel="appearance"] .sgroup-title .badge-lvl', props: ['height', ...box, ...paint, 'font-size', 'font-weight'] }
];

const engineCases: FrameCase[] = [
	{ name: 'hardware card', theirs: `${S} [data-panel="engine"] .card`, ours: '[data-panel="engine"] .card', props: ['margin-top', ...box, 'background-color'] },
	{ name: 'card title', theirs: `${S} [data-panel="engine"] .card h3`, ours: '[data-panel="engine"] .card h3', props: [...text, 'display', 'align-items', 'margin-top', 'margin-bottom'] },
	{ name: 'measure', theirs: `${S} [data-panel="engine"] .card h3 .btn`, ours: '[data-panel="engine"] .card h3 .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'values', theirs: `${S} [data-panel="engine"] .kv`, ours: '[data-panel="engine"] .kv', props: ['display', 'row-gap', 'font-size'] },
	{ name: 'value row', theirs: `${S} [data-panel="engine"] .kv > div`, ours: '[data-panel="engine"] .kv > div', props: ['display', 'justify-content', 'column-gap'] },
	{ name: 'value name', theirs: `${S} [data-panel="engine"] .kv .k`, ours: '[data-panel="engine"] .kv .k', props: ['color', 'font-size'] },
	{ name: 'engines title', theirs: `${S} [data-panel="engine"] .sgroup-title`, ours: '[data-panel="engine"] .sgroup-title', props: [...text, 'display', 'align-items', 'margin-top', 'margin-bottom'] },
	{ name: 'check', theirs: `${S} [data-panel="engine"] .sgroup-title .btn`, ours: '[data-panel="engine"] .sgroup-title .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'active', theirs: `${S} [data-panel="engine"] .srow-title .pill-live`, ours: '[data-panel="engine"] .srow-title .pill-live', props: ['height', ...box, ...paint, 'font-size', 'font-weight', 'column-gap'] },
	{ name: 'does not fit', theirs: `${S} [data-panel="engine"] .srow-ctrl .pill-off`, ours: '[data-panel="engine"] .srow-ctrl .pill-off', props: ['height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'download', theirs: `${S} [data-panel="engine"] .srow-ctrl .btn`, ours: '[data-panel="engine"] .srow-ctrl .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'memory', theirs: `${S} [data-panel="engine"] input.field.num`, ours: '[data-panel="engine"] input.field.num', props: ['width', 'height', ...box, 'font-size', 'text-align'] }
];

const keysCases: FrameCase[] = [
	{ name: 'row', theirs: `${S} [data-panel="keys"] .krow`, ours: '[data-panel="keys"] .krow', props: ['display', 'grid-template-columns', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'font-size'] },
	{ name: 'next row', theirs: `${S} [data-panel="keys"] .krow + .krow`, ours: '[data-panel="keys"] .krow + .krow', props: ['border-top-width', 'border-top-color', 'border-top-style'] },
	{ name: 'keys', theirs: `${S} [data-panel="keys"] .keys`, ours: '[data-panel="keys"] .keys', props: ['display', 'column-gap', 'direction'] },
	{ name: 'key', theirs: `${S} [data-panel="keys"] .keys kbd`, ours: '[data-panel="keys"] .keys kbd', props: ['font-family', 'font-size', ...box, ...paint, 'border-bottom-width'] }
];

// The settings that the search found, under their topic.
const searchCases: FrameCase[] = [
	{ name: 'found', theirs: `${S} .snav-hit`, ours: '.snav-hit', props: ['display', 'align-items', 'min-height', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'font-size', 'line-height', 'color', 'text-align'] },
	{ name: 'found words', theirs: `${S} .snav-hit mark`, ours: '.snav-hit mark', props: ['background-color', 'color', 'border-top-left-radius', 'padding-inline-start'] }
];

const aboutCases: FrameCase[] = [
	{ name: 'hero', theirs: `${S} [data-panel="about"] .about-hero`, ours: '[data-panel="about"] .about-hero', props: ['display', 'align-items', 'column-gap', ...box, 'background-color', 'margin-top'] },
	{ name: 'mark', theirs: `${S} [data-panel="about"] .about-hero .brand-mark`, ours: '[data-panel="about"] .about-hero .brand-mark', props: ['width', 'height', 'background-color', 'box-shadow'] },
	{ name: 'name', theirs: `${S} [data-panel="about"] .spark-text`, ours: '[data-panel="about"] .spark-text', props: ['background-image', 'color', 'font-size', 'font-weight'] },
	{ name: 'versions', theirs: `${S} [data-panel="about"] .kv`, ours: '[data-panel="about"] .kv', props: ['display', 'row-gap', 'font-size', 'margin-top', 'min-width'] },
	{ name: 'check', theirs: `${S} [data-panel="about"] .btn:not(.btn-ghost)`, ours: '[data-panel="about"] .btn:not(.btn-ghost)', props: ['height', ...box, ...paint, ...text] },
	{ name: 'licenses', theirs: `${S} [data-panel="about"] .btn-ghost`, ours: '[data-panel="about"] .btn-ghost', props: ['height', ...box, ...paint, ...text] }
];

const W = '#onboard';
const wizardCases: FrameCase[] = [
	{ name: 'wall', theirs: W, ours: '.onboard', props: ['position', 'display', 'z-index', 'background-color'] },
	{ name: 'card', theirs: `${W} .ob-card`, ours: '.ob-card', props: ['width', 'min-height', ...box, 'background-color', 'box-shadow', 'display', 'flex-direction'] },
	{ name: 'top', theirs: `${W} .ob-top`, ours: '.ob-top', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-inline-start'] },
	{ name: 'mark', theirs: `${W} .ob-top .brand-mark`, ours: '.ob-top .brand-mark', props: ['width', 'height', 'background-color', 'box-shadow'] },
	{ name: 'steps', theirs: `${W} .wsteps`, ours: '.ob-top .wsteps', props: ['display', 'column-gap', 'flex-grow'] },
	{ name: 'step', theirs: `${W} .wsteps li:not(.now)`, ours: '.ob-top .wsteps li:not(.now)', props: ['display', 'row-gap', 'font-size', 'color'] },
	{ name: 'open step', theirs: `${W} .wsteps li.now`, ours: '.ob-top .wsteps li.now', props: ['font-size', 'font-weight', 'color'] },
	{ name: 'open step bar', theirs: `${W} .wsteps li.now`, ours: '.ob-top .wsteps li.now', props: ['height', 'border-top-left-radius', 'background-color'], pseudo: '::before' },
	{ name: 'skip', theirs: `${W} [data-ob-skip]`, ours: '.ob-top .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'body', theirs: `${W} .ob-body`, ours: '.ob-body', props: ['padding-top', 'padding-bottom', 'padding-inline-start', 'display', 'align-content'] },
	{ name: 'title', theirs: `${W} [data-ob="1"] h2`, ours: '.ob-body h2', props: [...text, 'line-height', 'margin-bottom'] },
	{ name: 'lead', theirs: `${W} [data-ob="1"] .lead`, ours: '.ob-body .lead', props: ['color', 'font-size', 'line-height', 'max-width', 'margin-bottom'] },
	{ name: 'foot', theirs: `${W} .ob-foot`, ours: '.ob-foot', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-inline-start', 'border-top-width', 'border-top-color'] },
	{ name: 'next', theirs: `${W} #obNext`, ours: '.ob-foot .btn-primary', props: ['height', ...box, ...paint, ...text] }
];

const scanCases: FrameCase[] = [
	{ name: 'list', theirs: `${W} .hw-list`, ours: '.hw-list', props: ['display', 'row-gap'] },
	{ name: 'item', theirs: `${W} .hw-list li`, ours: '.hw-list li', props: ['display', 'grid-template-columns', 'column-gap', 'align-items', ...box, 'opacity'] },
	{ name: 'icon', theirs: `${W} .hw-list .srow-icon`, ours: '.hw-list .srow-icon', props: ['width', 'height', 'display', 'border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color', 'color'] },
	{ name: 'value', theirs: `${W} .hw-list .hv`, ours: '.hw-list .hv', props: ['font-weight', 'font-size'] },
	{ name: 'fits', theirs: `${W} .hw-list .fit-ok`, ours: '.hw-list .fit-ok', props: ['display', 'column-gap', 'font-size', 'font-weight', 'color'] },
	{ name: 'back', theirs: `${W} #obBack`, ours: '.ob-foot .btn:not(.btn-primary)', props: ['height', ...box, ...paint, ...text] }
];

const pickCases: FrameCase[] = [
	{ name: 'picks', theirs: `${W} .picks`, ours: '.picks', props: ['display', 'grid-template-columns', 'column-gap'] },
	{ name: 'pick', theirs: `${W} .pick[aria-pressed="false"]`, ours: '.picks .pick[aria-pressed="false"]', props: ['display', 'row-gap', 'padding-top', 'padding-inline-start', 'border-top-width', 'border-top-color', 'border-top-left-radius', 'background-color', 'text-align'] },
	{ name: 'chosen', theirs: `${W} .pick[aria-pressed="true"]`, ours: '.picks .pick[aria-pressed="true"]', props: ['border-top-color', 'box-shadow'] },
	{ name: 'role', theirs: `${W} .pick .pk`, ours: '.picks .pick .pk', props: ['display', 'font-size', 'font-weight', 'color'] },
	{ name: 'recommended', theirs: `${W} .pick .rec`, ours: '.picks .pick .rec', props: ['font-size', 'color', 'background-color', 'padding-inline-start', 'border-top-left-radius'] },
	{ name: 'name', theirs: `${W} .pick .pn`, ours: '.picks .pick .pn', props: ['font-size', 'font-weight'] },
	{ name: 'about', theirs: `${W} .pick .pd`, ours: '.picks .pick .pd', props: ['font-size', 'color', 'line-height'] },
	{ name: 'folder', theirs: `${W} [data-ob="3"] > .btn`, ours: '.ob-body .have .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'room above the folder', theirs: `${W} [data-ob="3"] > .btn`, ours: '.ob-body .have', props: ['margin-top'] },
	{ name: 'later', theirs: `${W} #obLater`, ours: '.ob-foot .btn-ghost', props: ['height', ...box, ...paint, ...text] }
];

async function compare(prototype: Page, page: Page, cases: FrameCase[]): Promise<string[]> {
	await page.mouse.move(0, 0);
	await prototype.mouse.move(0, 0);
	const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
	const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
	return compareFrame(cases, theirs, ours);
}

async function topic(prototype: Page, page: Page, id: string) {
	await page.goto(`/#/settings/${id}`);
	await expect(page.locator(`[data-panel="${id}"]`)).toBeVisible();
	await prototype.locator(`${S} .snav-item[data-spanel="${id}"]`).click();
	await expect(prototype.locator(`${S} [data-panel="${id}"]`)).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
	test(`the settings topics of wave UI-7 match the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(120_000);
		await openApp(page, 'settings/general', { theme, level: 'developer' });
		await page.addStyleTag({ content: still });
		const prototype = await openPrototype(context, theme);
		await prototype.evaluate(() => document.documentElement.setAttribute('data-level', 'developer'));
		await prototype.locator('.nav-item[data-go="settings"]').click();
		const problems: string[] = [];
		await topic(prototype, page, 'general');
		problems.push(...(await compare(prototype, page, generalCases)));
		const fields = [page.locator('.snav input'), prototype.locator(`${S} .snav input`)];
		for (const field of fields) await field.fill('שפ');
		await expect(page.locator('.snav-hit mark').first()).toBeVisible();
		await expect(prototype.locator(`${S} .snav-hit mark`).first()).toBeVisible();
		problems.push(...(await compare(prototype, page, searchCases)));
		for (const field of fields) await field.fill('');
		await topic(prototype, page, 'appearance');
		problems.push(...(await compare(prototype, page, appearanceCases)));
		await topic(prototype, page, 'engine');
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		await expect(page.locator('[data-panel="engine"] .pill-off')).toBeVisible();
		await expect(page.locator('[data-panel="engine"] .kv')).toBeVisible();
		problems.push(...(await compare(prototype, page, engineCases)));
		await topic(prototype, page, 'keys');
		problems.push(...(await compare(prototype, page, keysCases)));
		await topic(prototype, page, 'about');
		await expect(page.locator('[data-version]')).not.toBeEmpty();
		problems.push(...(await compare(prototype, page, aboutCases)));
		expect(problems).toEqual([]);
	});

	test(`the first-run wizard matches the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(120_000);
		await openApp(page, 'chat', { theme, onboarding: 'new', live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		await page.addStyleTag({ content: still });
		await expect(page.locator('[data-onboarding]')).toBeVisible();
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="settings"]').click();
		await prototype.locator(`${S} .snav-item[data-spanel="general"]`).click();
		await prototype.locator(`${S} [data-panel="general"] [data-onboard]`).click();
		await expect(prototype.locator(W)).toBeVisible();
		const problems = await compare(prototype, page, wizardCases);

		await prototype.locator('#obNext').click();
		await expect(prototype.locator(`${W} .hw-list li.done`)).toHaveCount(4);
		await page.getByRole('button', { name: 'בואו נתחיל' }).click();
		await expect(page.locator('.hw-list li.done')).toHaveCount(4);
		problems.push(...(await compare(prototype, page, scanCases)));

		await prototype.locator('#obNext').click();
		await page.getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(page.locator('.picks .pick')).toHaveCount(4);
		problems.push(...(await compare(prototype, page, pickCases)));
		expect(problems).toEqual([]);
	});
}
