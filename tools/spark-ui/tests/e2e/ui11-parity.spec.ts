// The new parts of wave UI-11 next to the approved prototype: the note of a branch, the bar of the search inside a
// conversation, the recycle bin and the prompt library.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { openApp } from './helpers';

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-style', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-size', 'font-weight'];
const flex = ['display', 'align-items', 'column-gap'];

const chatCases: FrameCase[] = [
	{ name: 'branch note', theirs: '.branch-note', ours: '.branch-note', props: [...flex, ...box, ...paint, 'font-size'] },
	{ name: 'branch note icon', theirs: '.branch-note svg', ours: '.branch-note svg', props: ['width', 'height', 'color'] },
	{ name: 'branch in the list', theirs: '#convLists .conv .br', ours: '.conv-row .conv svg', props: ['width', 'height', 'color'] },
	{ name: 'find bar', theirs: '#findBar', ours: '.find-bar', props: [...flex, ...box, 'border-bottom-width', 'border-bottom-color', 'background-color', 'font-size'] },
	{ name: 'find bar words', theirs: '#findBar .words', ours: '.find-bar .words', props: [...text, 'color', 'flex-grow'] },
	{ name: 'find bar place', theirs: '#findBar .count', ours: '.find-bar .count', props: [...text, 'color'] },
	{ name: 'find bar button', theirs: '#findNext', ours: '.find-bar [data-find-next]', props: ['width', 'height', 'color', 'border-top-left-radius'] },
	{ name: 'library button', theirs: '[data-sheet="promptSheet"]', ours: '.conv-foot button:has-text("ספריית הנחיות")', props: [...flex, 'height', ...paint, ...text] }
];

const B = '#binSheet';
const binCases: FrameCase[] = [
	{ name: 'bin text', theirs: `${B} .callout.info`, ours: '.sheet .callout.info', props: [...flex, ...box, ...paint, 'font-size'] },
	{ name: 'bin row', theirs: `${B} .bin-row:nth-child(2)`, ours: '.sheet .rows li:nth-child(2)', props: ['display', 'align-items', 'column-gap', ...box] },
	{ name: 'bin name', theirs: `${B} .bin-row .t`, ours: '.sheet .rows .t', props: [...text, 'color'] },
	{ name: 'bin days', theirs: `${B} .bin-row .sub`, ours: '.sheet .rows .sub', props: ['font-size', 'color', 'margin-top'] },
	{ name: 'restore', theirs: `${B} [data-bin-restore]`, ours: '.sheet [data-restore]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'delete for good', theirs: `${B} [data-bin-ask]`, ours: '.sheet [data-bin-ask]', props: ['width', 'height', 'color'] },
	{ name: 'empty the bin', theirs: '#binEmptyBtn', ours: '.sheet [data-bin-empty]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'empty the bin icon', theirs: '#binEmptyBtn svg', ours: '.sheet [data-bin-empty] svg', props: ['width', 'height'] },
	{ name: 'close', theirs: `${B} .sheet-foot [data-close]`, ours: '.sheet [data-bin-close]', props: ['height', ...box, ...paint, ...text] }
];

const P = '#promptSheet';
const promptCases: FrameCase[] = [
	{ name: 'library text', theirs: `${P} .callout.info`, ours: '.sheet .callout.info', props: [...flex, ...box, ...paint, 'font-size'] },
	{ name: 'variable', theirs: `${P} .callout .pvar`, ours: '.sheet .callout .pvar', props: [...paint, ...text, 'border-top-left-radius', 'padding-inline-start'] },
	{ name: 'prompt list', theirs: '#prList', ours: '.sheet .list', props: ['display', 'row-gap'] },
	{ name: 'prompt', theirs: `${P} .pcard:not(#prNew)`, ours: '.sheet [data-prompt]', props: ['display', 'row-gap', ...box, 'background-color'] },
	{ name: 'prompt name', theirs: `${P} #prList .nm`, ours: '.sheet [data-prompt] .nm', props: [...text, 'color'] },
	{ name: 'prompt shortcut', theirs: `${P} #prList kbd`, ours: '.sheet [data-prompt] kbd', props: [...box, ...paint, ...text] },
	{ name: 'prompt kind', theirs: `${P} #prList .tag`, ours: '.sheet [data-prompt] .tag', props: ['font-size', 'color'] },
	{ name: 'prompt text', theirs: `${P} #prList .pc-text`, ours: '.sheet [data-prompt] .text', props: ['font-size', 'color', 'line-height'] },
	{ name: 'use', theirs: `${P} [data-use]`, ours: '.sheet [data-prompt] .btn-primary', props: ['height', ...box, ...paint, ...text] },
	{ name: 'kinds', theirs: '#prCats', ours: '.sheet .seg', props: ['display', 'column-gap', ...box, 'background-color'] },
	{ name: 'new prompt', theirs: '#prNewBtn', ours: '.sheet [data-new-prompt]', props: [...flex, 'height', ...box, ...paint, ...text] }
];

async function compare(prototype: Page, page: Page, all: FrameCase[]): Promise<string[]> {
	await page.mouse.move(0, 0);
	await prototype.mouse.move(0, 0);
	const missing: string[] = [];
	const cases: FrameCase[] = [];
	for (const item of all) {
		const [theirs, ours] = [await prototype.locator(item.theirs).count(), await page.locator(item.ours).count()];
		if (theirs && ours) cases.push(item);
		else missing.push(`${item.name}: missing in ${theirs ? 'our page' : 'the prototype'}`);
	}
	const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props)));
	const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props)));
	return [...missing, ...compareFrame(cases, theirs, ours)];
}

async function store(page: Page, name: string): Promise<string> {
	const messages = [
		{ id: 'u1', parent: null, children: ['a1'], role: 'user', content: 'כמה זיכרון צריך?', created_at: 1 },
		{ id: 'a1', parent: 'u1', children: [], role: 'assistant', content: 'הזיכרון הפנוי מספיק.', created_at: 2, finish: 'stop' }
	];
	const response = await page.request.post('/api/conversations', { data: { name, model: 'qwen3-30b-a3b', settings: {}, messages, current: 'a1' } });
	return ((await response.json()) as { id: string }).id;
}

for (const theme of ['light', 'dark'] as const) {
	test(`the new parts have the styles of the prototype, ${theme}`, async ({ page, context }) => {
		await openApp(page, 'chat', { theme });
		await store(page, 'תכנון זיכרון');
		for (const name of ['ראשונה', 'שנייה']) await page.request.delete(`/api/conversations/${await store(page, name)}`);
		const prototype = await openPrototype(context, theme);

		// The search opens a conversation at the words, and then an answer of it becomes a branch.
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('זיכרון');
		await page.getByRole('option', { name: /תכנון זיכרון/ }).click();
		await expect(page.locator('.find-bar')).toBeVisible();
		await prototype.keyboard.press('Control+k');
		await prototype.locator('#palInput').fill('זיכרון');
		await prototype.locator('.pal-item.found').first().click();
		await expect(prototype.locator('#findBar')).toBeVisible();
		const barCases = chatCases.filter((item) => item.name.startsWith('find'));
		expect(await compare(prototype, page, barCases)).toEqual([]);
		await page.locator('.msg-ai').getByRole('button', { name: 'ענף חדש מהתשובה הזו' }).click();
		await prototype.locator('#msgsInner [data-fork]').last().click();
		await expect(page.locator('.branch-note')).toBeVisible();
		expect(await compare(prototype, page, chatCases.filter((item) => !barCases.includes(item)))).toEqual([]);

		await page.locator('.conv-foot').getByRole('button', { name: /סל המחזור/ }).click();
		await expect(page.locator('.sheet .rows li')).toHaveCount(2);
		await prototype.locator('.conv-foot [data-sheet="binSheet"]').click();
		// The first button of the sheet has the focus, and the ring is not a part of the comparison.
		expect(await compare(prototype, page, binCases)).toEqual([]);
		await page.keyboard.press('Escape');
		await prototype.keyboard.press('Escape');

		await page.locator('.conv-foot').getByRole('button', { name: 'ספריית הנחיות' }).click();
		await expect(page.locator('.sheet [data-prompt]')).toHaveCount(6);
		await prototype.locator('.conv-foot [data-sheet="promptSheet"]').click();
		expect(await compare(prototype, page, promptCases)).toEqual([]);
	});
}
