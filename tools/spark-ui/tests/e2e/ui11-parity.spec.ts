// The new parts of wave UI-11 next to the approved prototype: the note of a branch, the bar of the search inside a
// conversation, the recycle bin and the prompt library. Then projects and the summary of a long conversation, and the artifacts
// with the export, and the comparison of two models.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { go, openApp } from './helpers';
import { addProject, loaded, menuOf, openProject, script, store as storeIn } from './ui11-helpers';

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
	{ name: 'library button', theirs: '.conv-foot [data-place="promptView"]', ours: '.conv-foot a:has-text("ספריית הנחיות")', props: [...flex, 'height', ...paint, ...text] }
];

const PAGE_HEAD = [...flex, 'margin-bottom'];
const B = '#binView';
const binCases: FrameCase[] = [
	{ name: 'bin head', theirs: `${B} .page-head`, ours: '.page .page-head', props: PAGE_HEAD },
	{ name: 'bin title', theirs: `${B} .page-title`, ours: '.page .page-title', props: [...text, 'color', 'line-height'] },
	{ name: 'bin text', theirs: `${B} .page-sub`, ours: '.page .page-sub', props: [...text, 'color', 'margin-top'] },
	{ name: 'way back', theirs: `${B} .back-link`, ours: '.page [data-back]', props: ['width', 'height', ...box, 'color'] },
	{ name: 'open place in the list', theirs: '.conv-foot [aria-current]', ours: '.conv-foot [aria-current]', props: [...paint, 'font-weight'] },
	{ name: 'bin list', theirs: '#binList', ours: '.page .rows', props: ['border-top-width', 'border-top-color', 'border-top-left-radius', 'background-color'] },
	{ name: 'bin row', theirs: `${B} .bin-row:nth-child(2)`, ours: '.page .rows li:nth-child(2)', props: ['display', 'align-items', 'column-gap', ...box] },
	{ name: 'bin name', theirs: `${B} .bin-row .t`, ours: '.page .rows .t', props: [...text, 'color'] },
	{ name: 'bin days', theirs: `${B} .bin-row .sub`, ours: '.page .rows .sub', props: ['font-size', 'color', 'margin-top'] },
	{ name: 'restore', theirs: `${B} [data-bin-restore]`, ours: '.page [data-restore]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'delete for good', theirs: `${B} [data-bin-ask]`, ours: '.page [data-bin-ask]', props: ['width', 'height', 'color'] },
	{ name: 'empty the bin', theirs: '#binEmptyBtn', ours: '.page [data-bin-empty]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'empty the bin icon', theirs: '#binEmptyBtn svg', ours: '.page [data-bin-empty] svg', props: ['width', 'height'] }
];

const P = '#promptView';
const promptCases: FrameCase[] = [
	{ name: 'library head', theirs: `${P} .page-head`, ours: '.page .page-head', props: PAGE_HEAD },
	{ name: 'library text', theirs: `${P} .page-sub`, ours: '.page .page-sub', props: [...text, 'color', 'margin-top'] },
	{ name: 'library tools', theirs: `${P} .pr-tools`, ours: '.page .tools', props: [...flex, 'flex-wrap', 'margin-top', 'margin-bottom'] },
	{ name: 'library search', theirs: '#prSearch', ours: '.page .tools input', props: ['height', 'width', ...box, 'background-color', 'font-size'] },
	{ name: 'variable', theirs: `${P} .page-sub .pvar`, ours: '.page .page-sub .pvar', props: [...paint, ...text, 'border-top-left-radius', 'padding-inline-start'] },
	{ name: 'prompt list', theirs: '#prList', ours: '.page .list', props: ['display', 'row-gap', 'column-gap', 'grid-template-columns'] },
	{ name: 'prompt', theirs: `${P} .pcard:not(#prNew)`, ours: '.page [data-prompt]', props: ['display', 'row-gap', ...box, 'background-color'] },
	{ name: 'prompt name', theirs: `${P} #prList .nm`, ours: '.page [data-prompt] .nm', props: [...text, 'color'] },
	{ name: 'prompt shortcut', theirs: `${P} #prList kbd`, ours: '.page [data-prompt] kbd', props: [...box, ...paint, ...text] },
	{ name: 'prompt kind', theirs: `${P} #prList .tag`, ours: '.page [data-prompt] .tag', props: ['font-size', 'color'] },
	{ name: 'prompt text', theirs: `${P} #prList .pc-text`, ours: '.page [data-prompt] .text', props: ['font-size', 'color', 'line-height'] },
	{ name: 'use', theirs: `${P} [data-use]`, ours: '.page [data-prompt] .btn-primary', props: ['height', ...box, ...paint, ...text] },
	{ name: 'kinds', theirs: '#prCats', ours: '.page .seg', props: ['display', 'column-gap', ...box, 'background-color'] },
	{ name: 'new prompt', theirs: '#prNewBtn', ours: '.page [data-new-prompt]', props: [...flex, 'height', ...box, ...paint, ...text] }
];

const V = '#projectView';
const O = '[data-project-view]';
const projectCases: FrameCase[] = [
	{ name: 'project in the list', theirs: '#projList .conv-proj[aria-current="true"]', ours: '.conv-proj[aria-current="true"]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'project count', theirs: '#projList .conv-proj .n', ours: '.conv-proj .n', props: [...text, 'color'] },
	{ name: 'project name', theirs: '#pjName', ours: `${O} h2`, props: [...text, 'color', 'line-height'] },
	{ name: 'project text', theirs: '#pjDesc', ours: `${O} .page-sub`, props: ['font-size', 'color'] },
	{ name: 'project tile', theirs: `${V} .app-tile`, ours: `${O} .app-tile`, props: ['width', 'height', 'color', 'border-top-left-radius'] },
	{ name: 'project head', theirs: `${V} .proj-head`, ours: `${O} .proj-head`, props: flex },
	{ name: 'new chat in it', theirs: '#pjNew', ours: '[data-project-chat]', props: [...flex, 'height', ...box, ...paint, ...text] },
	{ name: 'project grid', theirs: `${V} .proj-grid`, ours: `${O} .proj-grid`, props: ['display', 'column-gap', 'align-items'] },
	{ name: 'card', theirs: `${V} .card`, ours: `${O} .card`, props: [...box, ...paint] },
	{ name: 'card title', theirs: `${V} .card h3`, ours: `${O} .card h3`, props: ['font-size', 'color', 'margin-bottom'] },
	{ name: 'card count', theirs: '#pjCount', ours: `${O} .card h3 .end`, props: [...text, 'color'] },
	{ name: 'conversation', theirs: '#pjConvs .sres', ours: `${O} .sres`, props: ['display', 'row-gap', ...box] },
	{ name: 'conversation name', theirs: '#pjConvs .sres .t', ours: `${O} .sres .t`, props: [...text, 'color'] },
	{ name: 'conversation details', theirs: '#pjConvs .sres .snip', ours: `${O} .sres .snip`, props: ['font-size', 'color', 'line-height'] },
	{ name: 'instructions', theirs: '#pjInst', ours: `${O} textarea`, props: [...box, ...paint, 'font-size'] },
	{ name: 'file', theirs: '#pjFiles .pfile:nth-child(2)', ours: `${O} .pfile:nth-of-type(2)`, props: ['display', 'column-gap', 'align-items', ...box, 'font-size'] },
	{ name: 'file icon', theirs: '#pjFiles .fi', ours: `${O} .pfile .fi`, props: ['width', 'height', ...box, ...paint] },
	{ name: 'file details', theirs: '#pjFiles .sub', ours: `${O} .pfile .sub`, props: ['font-size', 'color'] },
	{ name: 'meter text', theirs: '#pjMeter', ours: `${O} .ctx-meter`, props: ['display', 'row-gap', 'margin-top', 'font-size', 'color'] },
	{ name: 'meter number', theirs: '#pjMeter b', ours: `${O} .ctx-meter b`, props: ['color', 'font-weight'] },
	{ name: 'meter line', theirs: '#pjMeter .meter', ours: `${O} .ctx-meter .meter`, props: ['height', 'background-color', 'border-top-left-radius'] },
	{ name: 'model', theirs: '#pjModel', ours: `${O} select`, props: ['height', ...box, ...paint, 'font-size'] }
];

const S = '#projWindow';
const windowCases: FrameCase[] = [
	{ name: 'window text', theirs: `${S} .page-sub`, ours: '.window .about', props: ['font-size', 'color'] },
	{ name: 'window label', theirs: `${S} .fld .lbl`, ours: '.window label.lbl', props: [...text, 'color'] },
	{ name: 'window name', theirs: '#projName', ours: '.window input.field', props: ['height', 'border-top-left-radius', 'background-color', 'font-size'] },
	{ name: 'drop area', theirs: `${S} .drop`, ours: '.window .drop', props: ['display', 'row-gap', ...box, ...paint, 'font-size'] },
	{ name: 'drop icon', theirs: `${S} .drop > svg`, ours: '.window .drop > svg', props: ['width', 'height', 'color'] },
	{ name: 'create', theirs: '#projCreate', ours: '.window [data-create-project]', props: ['height', ...box, ...paint, ...text] }
];

const summaryCases: FrameCase[] = [
	{ name: 'note', theirs: '.compact-note', ours: '.compact-note', props: [...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'note line', theirs: '.compact-note .head', ours: '.compact-note .head', props: ['display', 'column-gap', 'height', ...box, 'color'] },
	{ name: 'note icon', theirs: '.compact-note .head > svg', ours: '.compact-note .head > svg', props: ['width', 'height', 'color'] },
	{ name: 'note tokens', theirs: '.compact-note .tokens', ours: '.compact-note .tokens', props: ['display', 'column-gap', 'color'] },
	{ name: 'note title', theirs: '.compact-note b', ours: '.compact-note b', props: ['color', 'font-weight'] },
	{ name: 'note button', theirs: '.compact-note .link-btn', ours: '.compact-note .link-btn', props: [...text, 'color'] },
	{ name: 'summary', theirs: '.compact-sum', ours: '.compact-sum', props: [...box, ...paint, 'margin-top'] }
];

const fullCases: FrameCase[] = [
	{ name: 'full window', theirs: '#full', ours: '.full', props: ['display', 'flex-direction', 'position', 'left', 'bottom', 'background-color'] },
	{ name: 'full window head', theirs: '#full .full-head', ours: '.full-head', props: [...flex, 'height', ...box, 'border-bottom-width', 'background-color'] },
	{ name: 'full window name', theirs: '#fullName', ours: '.full h2', props: [...text, 'color'] },
	{ name: 'full window page', theirs: '#fullPage', ours: '.full-page', props: ['background-color', 'flex-grow'] },
	{ name: 'full window foot', theirs: '#fullFoot', ours: '.full-foot', props: [...flex, ...box, ...paint, 'font-size', 'line-height'] }
];

const artifactCases: FrameCase[] = [
	{ name: 'frame in the message', theirs: '.made-block[data-block="icon"]', ours: '.msg-ai [data-made=""]', props: ['margin-top', 'margin-bottom', ...box] },
	{ name: 'open frame', theirs: '.made-block[data-block="page"]', ours: '.msg-ai [data-made="open"]', props: ['border-top-color'] },
	{ name: 'frame head', theirs: '.made-block .codeblock-head', ours: '.msg-ai .codeblock-head', props: [...flex, 'flex-wrap', ...box, ...paint, 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'frame tile', theirs: '.made-tile', ours: '.made-tile', props: ['width', 'height', ...box, ...paint] },
	{ name: 'frame tile icon', theirs: '.made-tile svg', ours: '.made-tile svg', props: ['width', 'height'] },
	{ name: 'frame name', theirs: '.made-name', ours: '.made-name', props: [...text, 'color'] },
	{ name: 'frame details', theirs: '.made-sub', ours: '.made-sub', props: [...text, 'color'] },
	{ name: 'full screen button', theirs: '.made-block [data-full]', ours: '.msg-ai [data-enlarge]', props: ['width', 'height', ...box, 'color'] },
	{ name: 'beside button', theirs: '.made-block[data-block="icon"] [data-art]', ours: '.msg-ai [data-made=""] [data-beside]', props: ['height', ...box, ...text, ...paint] },
	{ name: 'open beside button', theirs: '.made-block[data-block="page"] [data-art]', ours: '.msg-ai [data-made="open"] [data-beside]', props: [...paint] },
	{ name: 'panel', theirs: '#artPanel', ours: '.side-panel', props: ['display', 'flex-direction', 'width', 'background-color', 'border-inline-start-width', 'border-inline-start-color'] },
	{ name: 'panel head', theirs: '#artPanel .art-head', ours: '.side-panel .side-head', props: [...flex, 'height', ...box, 'border-bottom-width', 'border-bottom-color', 'background-color'] },
	{ name: 'panel tile', theirs: '#artIcon', ours: '.side-panel .at', props: ['width', 'height', ...box, ...paint] },
	{ name: 'panel name', theirs: '#artName', ours: '.side-panel h2', props: [...text, 'color'] },
	{ name: 'panel kind', theirs: '#artType', ours: '.side-panel .pill', props: [...box, ...paint, ...text] },
	{ name: 'panel tools', theirs: '#artPanel .art-tools', ours: '.side-panel .art-tools', props: [...flex, 'height', ...box, 'border-bottom-width', 'background-color'] },
	{ name: 'view or code', theirs: '#artPanel .seg', ours: '.side-panel .seg', props: ['display', 'column-gap', 'height', ...box, 'background-color'] },
	{ name: 'version', theirs: '#artPanel .art-ver', ours: '.side-panel .art-ver', props: [...flex, ...text, 'color'] },
	{ name: 'version button', theirs: '#artPrev', ours: '.side-panel .art-ver button', props: ['width', 'height', 'color'] },
	{ name: 'save', theirs: '#artSave', ours: '.art-tools > button:nth-of-type(2)', props: ['width', 'height', 'color'] },
	{ name: 'stage', theirs: '#artView', ours: '.art-stage', props: ['padding-top', 'padding-inline-start', 'flex-grow'] },
	{ name: 'frame', theirs: '#artPanel .art-frame', ours: '.art-frame', props: [...box, 'background-color', 'width'] },
	{ name: 'foot', theirs: '#artPanel .art-foot', ours: '.art-foot', props: [...flex, ...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'foot icon', theirs: '#artPanel .art-foot svg', ours: '.art-foot svg', props: ['width', 'height'] }
];

const E = '#exportWindow';
const exportCases: FrameCase[] = [
	{ name: 'export label', theirs: `${E} .fld .lbl`, ours: '.window .fld .lbl', props: [...text, 'color'] },
	{ name: 'what', theirs: '#expWhat', ours: '.window .seg', props: ['display', 'column-gap', 'height', ...box, 'background-color'] },
	{ name: 'formats', theirs: '#expFmt', ours: '.window .fmt-grid', props: ['display', 'column-gap', 'width'] },
	{ name: 'format', theirs: '[data-fmt="md"]', ours: '[data-format="md"]', props: ['display', 'row-gap', 'height', ...box, ...paint] },
	{ name: 'chosen format', theirs: '[data-fmt="pdf"]', ours: '[data-format="pdf"]', props: ['border-top-color', 'box-shadow'] },
	{ name: 'format icon', theirs: '[data-fmt="md"] svg', ours: '[data-format="md"] svg', props: ['width', 'height', 'color', 'margin-bottom'] },
	{ name: 'format name', theirs: '[data-fmt="md"] .nm', ours: '[data-format="md"] .nm', props: [...text, 'color'] },
	{ name: 'format details', theirs: '[data-fmt="md"] .sub', ours: '[data-format="md"] .sub', props: [...text, 'color'] },
	{ name: 'preview', theirs: '#expPreview', ours: '.window .doc-preview', props: ['display', ...box, 'background-color', 'width'] },
	{ name: 'paper', theirs: `${E} .doc-page`, ours: '.window .doc-page', props: ['padding-top', 'padding-inline-start', 'border-top-left-radius', ...paint, 'box-shadow', 'font-size', 'line-height', 'width', 'height'] },
	{ name: 'paper title', theirs: `${E} .doc-page h4`, ours: '.window .doc-page h1', props: ['font-size', 'color'] },
	{ name: 'paper details', theirs: `${E} .doc-page .meta`, ours: '.window .doc-page .about', props: ['font-size', 'color', 'border-bottom-width', 'border-bottom-color', 'padding-bottom'] },
	{ name: 'who', theirs: `${E} .doc-page .who`, ours: '.window .doc-page .who', props: ['font-weight'] },
	{ name: 'direction', theirs: '#expDir', ours: '.window select', props: ['height', ...box, ...paint, 'font-size'] },
	{ name: 'option', theirs: `${E} .check`, ours: '.window .check', props: [...flex, 'font-size', 'line-height'] },
	{ name: 'export', theirs: '#expGo', ours: '.window [data-export-go]', props: [...flex, 'height', ...box, ...paint, ...text] }
];

const compareCases: FrameCase[] = [
	{ name: 'compare bar', theirs: '.cmp-bar', ours: '.cmp-bar', props: [...flex, ...box, ...paint, 'font-size', 'line-height', 'margin-top'] },
	{ name: 'compare bar icon', theirs: '.cmp-bar > svg', ours: '.cmp-bar > svg', props: ['width', 'height', 'color'] },
	{ name: 'end', theirs: '#cmpEnd', ours: '[data-end-compare]', props: ['height', ...box, ...paint, ...text] },
	{ name: 'question', theirs: '#cmpQ', ours: '.cmp-prompt .bubble', props: [...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'columns', theirs: '.cmp-cols', ours: '.cmp-cols', props: ['display', 'column-gap', ...box] },
	{ name: 'column', theirs: '.cmp-col', ours: '.cmp-col', props: ['display', 'flex-direction', ...box, 'background-color'] },
	{ name: 'column head', theirs: '.cmp-head', ours: '.cmp-head', props: [...flex, ...box, 'background-color', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'column tile', theirs: '.cmp-head .hex-tile', ours: '.cmp-head .hex-tile', props: ['width', 'height'] },
	{ name: 'column model', theirs: '.cmp-head .field', ours: '.cmp-head .field', props: ['height', ...text, ...paint, 'border-top-left-radius'] },
	{ name: 'state', theirs: '.cmp-col:nth-child(2) .pill', ours: '[data-side="2"] .pill', props: [...box, ...paint, ...text] }
];
const compareWaits: FrameCase[] = [
	{ name: 'answer', theirs: '.cmp-body', ours: '.cmp-body', props: [...box, 'font-size', 'color'] },
	{ name: 'waiting', theirs: '.cmp-wait', ours: '.cmp-wait', props: ['display', 'align-items', 'column-gap', 'color', 'font-size', 'line-height'] },
	{ name: 'load now line', theirs: '.cmp-now', ours: '.cmp-now', props: [...flex, 'margin-top', 'font-size', 'color'] },
	{ name: 'load now', theirs: '[data-load-now]', ours: '[data-load-now]', props: ['height', ...box, ...paint, ...text] },
	{ name: 'recommendation', theirs: '.cmp-now [data-fit]', ours: '.cmp-now [data-fit]', props: ['color', 'font-size'] }
];
const compareDone: FrameCase[] = [
	{ name: 'state of a finished answer', theirs: '.cmp-col .pill', ours: '.cmp-col .pill', props: [...box, ...paint, ...text] },
	{ name: 'column foot', theirs: '.cmp-foot', ours: '.cmp-foot', props: ['display', 'row-gap', ...box] },
	{ name: 'numbers', theirs: '.cmp-foot .engine-card', ours: '.cmp-foot .engine-card', props: [...flex, 'color', 'font-size'] },
	{ name: 'number', theirs: '.cmp-foot .ec b', ours: '.cmp-foot .ec b', props: ['color', ...text] },
	{ name: 'go on', theirs: '[data-pick]', ours: '[data-pick]', props: ['height', ...box, ...paint, ...text] }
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
		// Until the search of the messages answers, the row is of the name only and opens the conversation without the words.
		await page.locator('.pal-item.found', { hasText: 'תכנון זיכרון' }).click();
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

		await page.locator('.conv-foot').getByRole('link', { name: /סל המחזור/ }).click();
		await expect(page.locator('.page .rows li')).toHaveCount(2);
		await prototype.locator('.conv-foot [data-place="binView"]').click();
		expect(await compare(prototype, page, binCases)).toEqual([]);

		await page.locator('.conv-foot').getByRole('link', { name: 'ספריית הנחיות' }).click();
		await expect(page.locator('.page [data-prompt]')).toHaveCount(6);
		await prototype.locator('.conv-foot [data-place="promptView"]').click();
		expect(await compare(prototype, page, promptCases)).toEqual([]);
	});
}

for (const theme of ['light', 'dark'] as const) {
	test(`projects and the summary have the styles of the prototype, ${theme}`, async ({ page, context }) => {
		await openApp(page, 'chat', { theme, level: 'advanced', live: loaded });
		const prototype = await openPrototype(context, theme);
		// The files take more than half of the context, as in the prototype.
		const id = await openProject(page, 'Spark Edge', { instructions: 'קצר.', files: [{ name: 'a.md', size: 1, text: 'word '.repeat(8000) }, { name: 'b.cpp', size: 1, text: 'word '.repeat(8000) }] });
		await storeIn(page, 'שיחה', ['word '.repeat(2500), 'word '.repeat(2500), 'q', 'a'], { project: id });
		await expect(page.locator('.ctx-meter')).toBeVisible();
		await expect(page.locator(`${O} .sres`)).toBeVisible();
		await prototype.locator('#projList [data-project]').first().click();
		expect(await compare(prototype, page, projectCases)).toEqual([]);

		await page.locator('[data-project-chat]').click();
		await prototype.locator('#pjNew').click();
		expect(await compare(prototype, page, [{ name: 'project of a new chat', theirs: '#ncProj', ours: '.nc-proj', props: [...flex, ...box, ...paint, 'font-size'] }, { name: 'its icon', theirs: '#ncProj svg', ours: '.nc-proj svg', props: ['width', 'height'] }])).toEqual([]);

		await page.locator('.conv-proj.add').click();
		await prototype.locator('.conv-proj.add').click();
		await expect(page.locator('.window .drop')).toBeVisible();
		expect(await compare(prototype, page, windowCases)).toEqual([]);
		await page.keyboard.press('Escape');
		await prototype.keyboard.press('Escape');

		await script(page, { summary: '## Goal' });
		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'דחיסת השיחה' }).click();
		await page.locator('.compact-note button').first().click();
		await prototype.locator('#convLists .conv').first().click({ button: 'right' });
		await prototype.locator('[data-ctx="compact"]').click();
		await prototype.locator('.compact-note button').first().click();
		expect(await compare(prototype, page, summaryCases)).toEqual([]);
	});
}

for (const theme of ['light', 'dark'] as const) {
	test(`artifacts and the export have the styles of the prototype, ${theme}`, async ({ page, context }) => {
		await openApp(page, 'chat', { theme, live: loaded });
		const site = (text: string) => `\`\`\`html\n<!doctype html><title>Page</title>${text}\n\`\`\``;
		const id = await storeIn(page, 'דף נחיתה', ['q', site('1'), 'q', `${site('2')}\n\n\`\`\`svg\n<svg viewBox="0 0 9 9" aria-label="Icon"></svg>\n\`\`\``], { project: await addProject(page, 'Spark Edge') });
		await go(page, `chat/${id}`);
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.conv', { hasText: 'דף נחיתה' }).first().click();
		await prototype.locator('[data-art="page"]').click();
		// The first answer has a frame too, of the older version.
		await page.locator('.msg-ai').first().evaluate((element) => element.remove());
		await page.locator('[data-beside]').first().click();
		await expect(page.locator('.art-frame iframe')).toBeVisible();
		expect(await compare(prototype, page, artifactCases)).toEqual([]);
		await prototype.locator('#artFull').click();
		await page.locator('.art-tools').getByRole('button', { name: 'מסך מלא' }).click();
		await expect(page.locator('.full iframe')).toBeVisible();
		expect(await compare(prototype, page, fullCases)).toEqual([]);
		await page.keyboard.press('Escape');
		await prototype.keyboard.press('Escape');

		await menuOf(page, 'דף נחיתה');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await prototype.locator('#convLists .conv').first().click({ button: 'right' });
		await prototype.locator('[data-ctx="export"]').click();
		await expect(page.locator('.window .doc-page')).toBeVisible();
		expect(await compare(prototype, page, exportCases)).toEqual([]);
	});
}

for (const theme of ['light', 'dark'] as const) {
	test(`the comparison of two models has the styles of the prototype, ${theme}`, async ({ page, context }) => {
		await openApp(page, 'chat', { theme, level: 'advanced', live: loaded });
		await script(page, { holdAt: 2 });
		await page.locator('[data-action="compare"]').click();
		await page.locator('[data-composer]').fill('hello');
		await page.locator('[data-composer]').press('Enter');
		await expect(page.locator('[data-load-now]')).toBeEnabled();
		const prototype = await openPrototype(context, theme);
		await prototype.locator('#cmpBtn').click();
		const second = prototype.locator('[data-cmp-sel]').nth(1);
		await second.selectOption('Phi-5-mini');
		// The first model of the prototype writes for a few seconds. It starts again and stops, so the second one waits as long as the test reads.
		await second.evaluate((element) => {
			element.dispatchEvent(new Event('change', { bubbles: true }));
			for (let id = window.setTimeout(() => {}); id > 0; id -= 1) window.clearInterval(id);
		});
		expect(await compare(prototype, page, [...compareCases, ...compareWaits])).toEqual([]);

		await script(page, { holdAt: null });
		await expect(page.locator('[data-pick]')).toHaveCount(2);
		await second.dispatchEvent('change');
		await expect(prototype.locator('[data-pick]').first()).toBeVisible({ timeout: 15_000 });
		expect(await compare(prototype, page, compareDone)).toEqual([]);
	});
}
