// Wave UI-5 next to the approved prototype: the three tabs of the Tools screen, the sheets of an MCP server and of its
// resources, a tool card in an answer, the "/" menu, and the export of conversations in Settings > Privacy.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { answers, composer, open, send, turns } from './tools-helpers';

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-family', 'font-size', 'font-weight'];
const T = '#screen-tools';

const servers = [
	{
		name: '\u05e7\u05d1\u05e6\u05d9\u05dd \u05de\u05e7\u05d5\u05de\u05d9\u05d9\u05dd',
		command: 'npx @modelcontextprotocol/server-filesystem D:\\Projects',
		tools: [
			{ name: 'read_file', title: 'Read a file', description: 'Reads a text file.', kind: 'read', permission: 'always', row_param: '' },
			{ name: 'write_file', title: 'Write a file', description: 'Writes a file.', kind: 'files', permission: 'ask', row_param: '' }
		],
		resources: [{ uri: 'file:///D:/Projects/README.md', name: 'README.md', mimeType: 'text/markdown', size: 4096 }],
		templates: [{ uriTemplate: 'file:///{path}', name: 'A file' }],
		prompts: [{ name: 'summary', title: 'Summary', description: 'Sums up a text' }, { name: 'review', title: 'Review', description: 'Reviews a text' }]
	},
	{ name: 'GitHub', kind: 'http', url: 'https://api.githubcopilot.com/mcp/', status: 'error', reason: 'refused', attempted: Date.now() - 65_000 },
	{ name: 'SQLite', command: 'uvx mcp-server-sqlite', enabled: false }
];

const serverCases: FrameCase[] = [
	{ name: 'page head inner', theirs: `${T} > .page-top > .page-inner`, ours: '.page > .page-top > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'page body inner', theirs: `${T} > .page-scroll > .page-inner`, ours: '.page > .page-scroll > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'page title', theirs: `${T} .page-title`, ours: '.page .page-title', props: [...text, 'line-height', 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'tab list', theirs: `${T} [role="tablist"]`, ours: '.page [role="tablist"]', props: ['display', ...box, 'background-color', 'column-gap', 'height'] },
	{ name: 'chosen tab', theirs: `${T} [role="tab"][aria-selected="true"]`, ours: '.page [role="tab"][aria-selected="true"]', props: ['height', ...box, ...paint, ...text, 'box-shadow', 'text-decoration-line'] },
	{ name: 'tab count', theirs: `${T} [role="tab"] .count`, ours: '.page [role="tab"] .count', props: ['min-width', 'height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'explanation', theirs: `${T} [data-tabpanel="servers"] > .callout`, ours: '#tools-panel > .callout.what', props: ['display', 'column-gap', 'margin-top', 'margin-bottom', ...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'list', theirs: `${T} .srv-list`, ours: '#tools-panel .srv-list', props: ['display', 'row-gap'] },
	{ name: 'server', theirs: `${T} .srv`, ours: '#tools-panel .srv', props: [...box, 'background-color', 'overflow-x'] },
	{ name: 'server head', theirs: `${T} .srv-head`, ours: '#tools-panel .srv-head', props: ['display', 'align-items', 'column-gap', ...box] },
	{ name: 'server tile', theirs: `${T} .app-tile`, ours: '#tools-panel .app-tile', props: ['width', 'height', 'border-top-left-radius', ...paint, 'font-weight', 'font-size'] },
	{ name: 'server name', theirs: `${T} .acard-name`, ours: '#tools-panel .srv-name', props: [...text, 'margin-top', 'margin-bottom'] },
	{ name: 'server sub', theirs: `${T} .srv-sub`, ours: '#tools-panel .srv-sub', props: ['display', 'align-items', 'column-gap', 'font-size', 'color', 'margin-top'] },
	{ name: 'server address', theirs: `${T} .srv-sub code`, ours: '#tools-panel .srv-sub code', props: ['font-family', 'font-size', 'direction', 'color'] },
	{ name: 'connected', theirs: `${T} .srv .pill-live`, ours: '#tools-panel .srv .pill-live', props: ['height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'not answering', theirs: `${T} .srv .pill-miss`, ours: '#tools-panel .srv .pill-miss', props: ['height', ...box, ...paint, 'font-size', 'font-weight', 'column-gap'] },
	{ name: 'off', theirs: `${T} .srv .pill-off`, ours: '#tools-panel .srv .pill-off', props: ['height', ...box, ...paint, 'font-size'] },
	{ name: 'server controls', theirs: `${T} .srv-ctrl`, ours: '#tools-panel .srv-ctrl', props: ['display', 'align-items', 'column-gap'] },
	{ name: 'server body', theirs: `${T} .srv-body`, ours: '#tools-panel .srv-body', props: ['border-top-width', 'border-top-color', 'background-color'] },
	{ name: 'tool', theirs: `${T} .tool-row`, ours: '#tools-panel .tool-row', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end'] },
	{ name: 'tool name', theirs: `${T} .tool-row .tn`, ours: '#tools-panel .tool-row .tn', props: ['display', 'align-items', 'column-gap', 'font-size', 'font-weight'] },
	{ name: 'tool code', theirs: `${T} .tool-row .tn code`, ours: '#tools-panel .tool-row .tn code', props: ['font-family', 'font-size', 'font-weight', 'color', 'direction'] },
	{ name: 'tool about', theirs: `${T} .tool-row .td`, ours: '#tools-panel .tool-row .td', props: ['font-size', 'color'] },
	{ name: 'changes files', theirs: `${T} .tool-row .warn-chip`, ours: '#tools-panel .tool-row .warn-chip', props: ['display', 'column-gap', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'server foot', theirs: `${T} .srv-foot`, ours: '#tools-panel .srv-foot', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'font-size', 'color'] },
	{ name: 'resources link', theirs: `${T} .srv-foot .link-btn`, ours: '#tools-panel .srv-foot .link-btn', props: [...paint, ...text] },
	{ name: 'error', theirs: `${T} .srv .callout.err`, ours: '#tools-panel .srv .callout.err', props: ['display', 'align-items', 'column-gap', ...box, ...paint, 'font-size', 'line-height'] }
];

const rows = (panel: string): FrameCase[] => [
	{ name: `${panel} group`, theirs: `${T} [data-tabpanel="${panel}"] .sgroup`, ours: '#tools-panel .sgroup', props: ['margin-top', ...box, 'background-color'] },
	{ name: `${panel} row`, theirs: `${T} [data-tabpanel="${panel}"] .srow`, ours: '#tools-panel .srow', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'min-height', 'grid-template-columns'] },
	{ name: `${panel} row icon`, theirs: `${T} [data-tabpanel="${panel}"] .srow-icon`, ours: '#tools-panel .srow-icon', props: ['color', 'width'] },
	{ name: `${panel} row title`, theirs: `${T} [data-tabpanel="${panel}"] .srow-title`, ours: '#tools-panel .srow-title', props: [...text, 'color'] },
	{ name: `${panel} row text`, theirs: `${T} [data-tabpanel="${panel}"] .srow-desc`, ours: '#tools-panel .srow-desc', props: ['font-size', 'color', 'line-height'] },
	{ name: `${panel} row end`, theirs: `${T} [data-tabpanel="${panel}"] .srow-ctrl`, ours: '#tools-panel .srow-ctrl', props: ['display', 'align-items', 'column-gap'] }
];
const builtinCases: FrameCase[] = [
	...rows('builtin'),
	{ name: 'builtin sub', theirs: `${T} [data-tabpanel="builtin"] > .page-sub`, ours: '#tools-panel > .page-sub', props: ['font-size', 'color', 'margin-top', 'margin-inline-start'] },
	{ name: 'folder title', theirs: `${T} [data-tabpanel="builtin"] .sgroup-title`, ours: '#tools-panel .sgroup-title', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'folder path', theirs: `${T} [data-tabpanel="builtin"] .mono-in`, ours: '#tools-panel .mono-in', props: ['font-family', 'font-size', 'direction', 'color'] },
	{ name: 'warning', theirs: `${T} [data-tabpanel="builtin"] .warn-chip`, ours: '#tools-panel .warn-chip', props: ['display', ...box, ...paint, 'font-size', 'margin-inline-start'] },
	{ name: 'code permission', theirs: `${T} [data-tabpanel="builtin"] .seg.sm`, ours: '#tools-panel .seg.sm', props: ['display', 'height', ...box, 'background-color'] }
];
const behaviorCases: FrameCase[] = [...rows('behavior'), { name: 'number', theirs: `${T} [data-tabpanel="behavior"] .num`, ours: '#tools-panel .num', props: ['width', 'height', ...box, ...paint, ...text] }];

const sheet = (id: string): FrameCase[] => [
	{ name: `${id} sheet`, theirs: `#${id} .sheet`, ours: '.sheet', props: ['width', 'max-width', ...box, 'background-color', 'box-shadow', 'display'] },
	{ name: `${id} head`, theirs: `#${id} .sheet-head`, ours: '.sheet .sheet-head', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-inline-start'] },
	{ name: `${id} title`, theirs: `#${id} .sheet-head h2`, ours: '.sheet .sheet-head h2', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: `${id} body`, theirs: `#${id} .sheet-body`, ours: '.sheet .sheet-body', props: ['display', 'row-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'overflow-y'] },
	{ name: `${id} foot`, theirs: `#${id} .sheet-foot`, ours: '.sheet .sheet-foot', props: ['display', 'column-gap', 'padding-top', 'padding-inline-start', 'border-top-width'] },
	{ name: `${id} label`, theirs: `#${id} .lbl`, ours: '.sheet .lbl', props: [...text, 'color'] }
];
const mcpCases: FrameCase[] = [
	...sheet('mcpSheet'),
	{ name: 'kinds', theirs: '#mcpSheet .seg', ours: '.sheet .seg', props: ['width', 'height', ...box, 'background-color'] },
	{ name: 'fields of the kind', theirs: '#mcpSheet .stack', ours: '.sheet .stack', props: ['display', 'row-gap', 'margin-top'] },
	{ name: 'command', theirs: '#mcpCmd', ours: '.sheet .stack .field.mono', props: ['height', ...box, ...paint, 'font-family', 'font-size', 'direction'] },
	{ name: 'command hint', theirs: '#mcpSheet .hint', ours: '.sheet .hint', props: ['font-size', 'color', 'line-height'] },
	{ name: 'variables', theirs: '#mcpSheet .kv-rows', ours: '.sheet .kv-rows', props: ['display', 'row-gap'] },
	{ name: 'variable', theirs: '#mcpSheet .input-row', ours: '.sheet .input-row', props: ['display', 'align-items', 'column-gap'] },
	{ name: 'variable field', theirs: '#mcpSheet .input-row .field', ours: '.sheet .input-row .field', props: ['height', 'width', 'font-size', 'font-family', ...box] },
	{ name: 'actions', theirs: '#mcpSheet .inline-actions', ours: '.sheet .inline-actions', props: ['display', 'align-items', 'column-gap'] },
	{ name: 'json', theirs: '#mcpJson', ours: '.sheet textarea', props: [...box, ...paint, 'font-family', 'font-size', 'min-height', 'direction'] }
];
const resourceCases: FrameCase[] = [
	...sheet('resSheet'),
	{ name: 'resources', theirs: '#resSheet .res-list', ours: '.sheet .res-list', props: ['display', 'row-gap', ...box] },
	{ name: 'resource', theirs: '#resSheet .res', ours: '.sheet .res', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start'] },
	{ name: 'resource name', theirs: '#resSheet .rn', ours: '.sheet .rn', props: ['font-size', 'font-weight'] },
	{ name: 'resource address', theirs: '#resSheet .rd', ours: '.sheet .rd', props: ['font-size', 'color'] },
	{ name: 'resource preview', theirs: '#resPrev1', ours: '.sheet .res-prev', props: [...box, ...paint, 'font-family', 'font-size', 'margin-top', 'direction'] },
	{ name: 'template', theirs: '#resSheet .res-tpl', ours: '.sheet .res-tpl', props: ['display', 'row-gap', 'padding-top', 'padding-bottom', 'padding-inline-start'] }
];

const chatCases: FrameCase[] = [
	{ name: 'tool card', theirs: '#screen-chat .tool-card', ours: '.msg-ai .tool', props: ['border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color', 'margin-bottom', 'font-size', 'height', 'width'] },
	{ name: 'tool card inside', theirs: '#screen-chat .tool-card', ours: '.msg-ai .tool-card', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end'] },
	{ name: 'tool card icon', theirs: '#screen-chat .tool-card .ti', ours: '.msg-ai .tool-card .ti', props: ['width', 'height', 'border-top-left-radius', ...paint] },
	{ name: 'tool card code', theirs: '#screen-chat .tool-card code', ours: '.msg-ai .tool-card code', props: ['background-color', 'padding-inline-start', 'border-top-left-radius', 'font-family', 'font-size', 'color', 'direction'] },
	{ name: 'tool card end', theirs: '#screen-chat .tool-card .ok', ours: '.msg-ai .tool-card .end', props: ['display', 'align-items', 'column-gap', 'font-size', 'color'] },
	{ name: 'menu', theirs: '#slashWrap', ours: '.composer .slash, .slash', props: ['position', ...box, 'background-color', 'box-shadow'] },
	{ name: 'menu head', theirs: '#slashWrap .slash-head', ours: '.slash .slash-head', props: ['display', 'justify-content', 'padding-top', 'padding-bottom', 'padding-inline-start', 'font-size', 'font-weight', 'color'] },
	{ name: 'menu item', theirs: '#slashWrap .slash-item', ours: '.slash .slash-item', props: ['display', 'column-gap', 'row-gap', 'padding-top', 'padding-inline-start', 'border-top-left-radius', 'background-color'] },
	{ name: 'menu item name', theirs: '#slashWrap .slash-item .nm', ours: '.slash .slash-item .nm', props: ['font-size', 'font-weight'] }
];

const P = '#screen-settings [data-panel="privacy"]';
const privacyCases: FrameCase[] = [
	{ name: 'promise', theirs: `${P} .callout.ok`, ours: '[data-panel="privacy"] .callout.ok', props: ['margin-top', 'display', 'column-gap', ...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'title', theirs: `${P} .sgroup-title`, ours: '[data-panel="privacy"] .sgroup-title', props: [...text, 'margin-top', 'margin-bottom'] },
	{ name: 'row', theirs: `${P} .srow`, ours: '[data-panel="privacy"] .srow', props: ['display', 'align-items', 'column-gap', 'padding-top', 'padding-inline-start'] },
	{ name: 'row end', theirs: `${P} .srow-ctrl`, ours: '[data-panel="privacy"] .srow-ctrl', props: ['display', 'align-items', 'column-gap'] },
	{ name: 'export', theirs: `${P} .srow-ctrl .btn`, ours: '[data-panel="privacy"] .srow-ctrl .btn', props: ['height', ...box, ...paint, ...text] }
];

async function compare(prototype: Page, page: Page, cases: FrameCase[]): Promise<string[]> {
	await page.mouse.move(0, 0);
	await prototype.mouse.move(0, 0);
	const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
	const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
	return compareFrame(cases, theirs, ours);
}

const still = '*, *::before, *::after { animation: none !important; transition: none !important; }';

for (const theme of ['light', 'dark'] as const) {
	test(`the Tools screen and its sheets match the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(60_000);
		await open(page, 'tools/servers', { theme, servers, tools: { folder: { path: 'D:\\Projects\\spark-site' } } });
		await page.addStyleTag({ content: still });
		await page.locator('.srv-head').first().getByRole('button').click();
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="tools"]').click();
		await expect(prototype.locator(T)).toBeVisible();
		const problems = await compare(prototype, page, serverCases);

		await page.locator('.srv-foot .link-btn').last().click();
		await page.locator('.sheet .res .btn').first().click();
		await expect(page.locator('.sheet .res-prev').first()).toBeVisible();
		await prototype.locator(`${T} [data-sheet="resSheet"]`).click();
		await prototype.locator('#resSheet [data-toggle="resPrev1"]').click();
		problems.push(...(await compare(prototype, page, resourceCases)));
		await page.keyboard.press('Escape');
		await prototype.locator('#resSheet .sheet-foot [data-close]').click();

		await page.locator('.head-actions .btn-primary').click();
		await page.locator('.sheet .fld .btn-sm').first().click();
		await page.locator('.sheet .inline-actions .link-btn').click();
		await prototype.locator(`${T} .head-actions [data-sheet="mcpSheet"]`).click();
		await prototype.locator('#mcpSheet [data-toggle="mcpJson"]').click();
		problems.push(...(await compare(prototype, page, mcpCases)));
		await page.keyboard.press('Escape');
		await prototype.locator('#mcpSheet .sheet-foot [data-close]').click();

		for (const [tab, cases] of [['builtin', builtinCases], ['behavior', behaviorCases]] as const) {
			await page.locator(`#tools-tab-${tab}`).click();
			await prototype.locator(`${T} [data-tab="${tab}"]`).click();
			await expect(page.locator(`#tools-panel[data-tab="${tab}"] .srow`).first()).toBeVisible();
			problems.push(...(await compare(prototype, page, cases)));
		}
		expect(problems).toEqual([]);
	});

	test(`a tool in an answer, the "/" menu and the export match the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(60_000);
		await open(page, 'chat', { theme, servers });
		await page.addStyleTag({ content: still });
		await turns(page, { calls: [{ name: 'computer_status' }] }, { reply: 'OK' });
		await send(page, 'check');
		await expect(answers(page)).toContainText('OK');
		await composer(page).pressSequentially('/');
		await expect(page.locator('.slash .slash-item').first()).toBeVisible();
		const prototype = await openPrototype(context, theme);
		await expect(prototype.locator('#screen-chat .tool-card')).toBeVisible();
		await prototype.locator('#composerInput').click();
		await prototype.keyboard.type('/');
		await expect(prototype.locator('#slashWrap')).toBeVisible();
		const problems = await compare(prototype, page, chatCases);

		await page.locator('.rail [data-area="settings"]').click();
		await page.locator('.snav-item[href="#/settings/privacy"]').click();
		await expect(page.locator('[data-panel="privacy"]')).toBeVisible();
		await prototype.keyboard.press('Escape');
		await prototype.locator('.nav-item[data-go="settings"]').click();
		await prototype.locator('.snav-item[data-spanel="privacy"]').click();
		problems.push(...(await compare(prototype, page, privacyCases)));
		expect(problems).toEqual([]);
	});
}
