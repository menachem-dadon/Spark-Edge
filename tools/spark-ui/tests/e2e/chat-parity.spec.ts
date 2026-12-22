// Wave UI-4 screens next to the approved prototype: the chat (list, head, messages, message box, inspector), the new
// chat and Settings > Chat. Each case reads the same element in both pages and compares the computed styles.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { openApp } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function live() {
	return {
		models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false },
		metrics: {
			models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, prompt_tokens_per_second: 40, drive_bytes_per_second: 182 * MB, engine: true, paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.58, cache_committed_bytes: 2.3 * GB, cache_limit_bytes: 2.3 * GB, resident_experts: 900, bytes_read: 1 } } },
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	};
}

// The conversation of the prototype: a question, and two versions of an answer with thinking, a list, code and the engine card.
async function seed(page: Page): Promise<string> {
	const now = Date.now();
	const timings = { predicted_n: 120, predicted_per_second: 3.1, predicted_ms: 38_000, prompt_n: 40, cache_n: 460, drive_bytes: 214 * MB, expert_hit_rate: 0.58 };
	const content = 'אפשר, ובנוחות יחסית:\n\n- ההקשר עצמו יתפוס כ-1.2GB.\n- החלקים הקבועים יישארו בזיכרון.\n\n```powershell\nllama-server --ctx-size 32768\n```\n\nבכתיבה צפויה מהירות של כ-3 טוקנים לשנייה.';
	const messages = [
		{ id: 'u1', parent: null, children: ['a1', 'a2'], role: 'user', content: 'איך אני מריץ את Qwen4 עם הקשר של 32K?', created_at: now },
		{ id: 'a1', parent: 'u1', children: [], role: 'assistant', content: 'גרסה ראשונה.', model: 'qwen3-30b-a3b', created_at: now, finish: 'stop', timings },
		{ id: 'a2', parent: 'u1', children: [], role: 'assistant', content, reasoning: 'צריך לבדוק כמה זיכרון פנוי.', thinking_ms: 8000, first_token_ms: 2400, model: 'qwen3-30b-a3b', created_at: now, finish: 'stop', timings }
	];
	await page.request.post('/api/conversations', { data: { name: 'שיחה אחרת', model: 'qwen3-30b-a3b', settings: {}, messages: [], current: null } });
	const response = await page.request.post('/api/conversations', { data: { name: 'תכנון זיכרון ל-Qwen4', model: 'qwen3-30b-a3b', settings: {}, messages, current: 'a2' } });
	return ((await response.json()) as { id: string }).id;
}

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-family', 'font-size', 'font-weight'];
const C = '#screen-chat';

const chatCases: FrameCase[] = [
	{ name: 'chat grid', theirs: `${C} .chat`, ours: '.chat', props: ['display', 'grid-template-columns', 'height'] },
	{ name: 'list', theirs: `${C} .conv-list`, ours: '.conv-list', props: ['display', 'flex-direction', 'border-inline-end-width', 'border-inline-end-color'] },
	{ name: 'list top', theirs: `${C} .conv-top`, ours: '.conv-top', props: ['display', 'row-gap', ...box] },
	{ name: 'new chat button', theirs: `${C} .conv-top .btn-primary`, ours: '.conv-top .btn-primary', props: ['justify-content', 'height', ...paint, ...text] },
	{ name: 'new chat keys', theirs: `${C} .conv-top .btn-primary kbd`, ours: '.conv-top .btn-primary kbd', props: ['margin-inline-start', 'background-color', 'color'] },
	{ name: 'search toggle', theirs: '#chatSearchToggle', ours: '.conv-new .icon-btn', props: ['display', 'height', 'width', 'color'] },
	{ name: 'list scroll', theirs: `${C} .conv-scroll`, ours: '.conv-scroll', props: ['overflow-y', ...box] },
	{ name: 'group title', theirs: `${C} .conv-group`, ours: '.conv-group', props: [...text, 'color', ...box] },
	{ name: 'conversation', theirs: `${C} .conv:not([aria-current])`, ours: '.conv:not([aria-current])', props: ['display', 'align-items', 'column-gap', 'height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'current conversation', theirs: `${C} .conv[aria-current="true"]`, ours: '.conv[aria-current="true"]', props: [...paint, 'font-weight'] },
	{ name: 'main', theirs: `${C} .chat-main`, ours: '.chat-main', props: ['display', 'flex-direction', 'background-color'] },
	{ name: 'head', theirs: `${C} .chat-head`, ours: '.chat-head', props: ['height', 'display', 'align-items', 'column-gap', 'padding-inline-start', 'padding-inline-end', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'title', theirs: `${C} .chat-title`, ours: '.chat-title', props: ['font-size', 'font-weight', 'padding-inline-start', 'margin-top', 'margin-bottom'] },
	{ name: 'list button', theirs: '#listToggle', ours: '.chat-head [data-toggle="list"]', props: ['width', 'height', 'color'] },
	{ name: 'settings button', theirs: '#inspToggle', ours: '.chat-head [data-toggle="inspector"]', props: ['width', 'height', 'color'] },
	{ name: 'model chip', theirs: `${C} .chat-head .model-chip`, ours: '.chat-head .model-chip', props: ['column-gap', 'height', ...box, 'background-color', 'font-size'] },
	{ name: 'model actions', theirs: `${C} .model-actions`, ours: '.chat-head .model-actions', props: ['display', 'align-items', 'column-gap', 'direction', 'width'] },
	{ name: 'model picture', theirs: '#chipFace', ours: '.chat-head .model-chip .face', props: ['width', 'height', 'display'] },
	{ name: 'quantization tag', theirs: '#chipTags .quant', ours: '.chat-head .model-chip .mtag.quant', props: ['height', ...box, ...paint, ...text] },
	{ name: 'ability tag', theirs: '#chipTags .tools', ours: '.chat-head .model-chip .mtag.tools', props: ['height', ...box, ...paint] },
	{ name: 'unload button', theirs: '#chatUnload', ours: '.chat-head .eject', props: ['width', 'color', 'border-inline-start-width', 'border-inline-start-color'] },
	{ name: 'messages', theirs: `${C} .msgs`, ours: '.msgs', props: ['overflow-y', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end'] },
	{ name: 'messages column', theirs: `${C} .msgs-inner`, ours: '.msgs-inner', props: ['max-width', 'display', 'flex-direction', 'row-gap', 'font-size'] },
	{ name: 'user message', theirs: `${C} .msg-user`, ours: '.msg-user', props: ['align-self', 'max-width', 'display', 'row-gap', 'justify-items'] },
	{ name: 'bubble', theirs: `${C} .msg-user .bubble`, ours: '.msg-user .bubble', props: [...box, 'border-end-end-radius', 'background-color', 'line-height'] },
	{ name: 'answer', theirs: `${C} .msg-ai`, ours: '.msg-ai', props: ['line-height'] },
	{ name: 'answer paragraph', theirs: `${C} .msg-ai p`, ours: '.msg-ai .body p', props: ['margin-top', 'margin-bottom'] },
	{ name: 'answer list', theirs: `${C} .msg-ai ul`, ours: '.msg-ai .body ul', props: ['margin-top', 'margin-bottom', 'padding-inline-start'] },
	{ name: 'thinking button', theirs: `${C} .msg-ai .think`, ours: '.msg-ai .think', props: ['align-items', 'column-gap', 'height', ...box, ...paint, 'font-size'] },
	{ name: 'code block', theirs: `${C} .codeblock`, ours: '.msg-ai .codeblock', props: ['direction', 'border-top-width', 'border-top-color', 'border-top-left-radius', 'background-color', 'margin-top', 'margin-bottom'] },
	{ name: 'code head', theirs: `${C} .codeblock-head`, ours: '.msg-ai .codeblock-head', props: ['display', 'align-items', 'padding-top', 'padding-left', 'padding-right', 'font-size', 'color', 'border-bottom-width', 'background-color'] },
	{ name: 'code copy button', theirs: `${C} .codeblock-head .btn`, ours: '.msg-ai .codeblock-head .btn', props: ['height', 'column-gap', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'code copy icon', theirs: `${C} .codeblock-head .btn svg`, ours: '.msg-ai .codeblock-head .btn svg', props: ['width', 'height'] },
	{ name: 'code', theirs: `${C} .codeblock pre`, ours: '.msg-ai .codeblock pre', props: ['margin-top', 'padding-top', 'padding-left', 'font-family', 'font-size', 'line-height'] },
	{ name: 'engine card', theirs: `${C} .msg-ai .engine-card`, ours: '.msg-ai .engine-card', props: ['display', 'flex-wrap', 'column-gap', 'row-gap', 'font-size', 'color', 'margin-top'] },
	{ name: 'engine value', theirs: `${C} .msg-ai .engine-card .ec`, ours: '.msg-ai .engine-card .ec', props: ['display', 'align-items', 'column-gap', 'white-space'] },
	{ name: 'engine number', theirs: `${C} .msg-ai .engine-card .ec b`, ours: '.msg-ai .engine-card .ec b', props: ['color', 'font-weight'] },
	{ name: 'answer tools', theirs: `${C} .msg-ai .msg-tools`, ours: '.msg-ai .msg-tools', props: ['display', 'align-items', 'column-gap', 'margin-top'] },
	{ name: 'versions', theirs: `${C} .msg-ai .branch`, ours: '.msg-ai .branch', props: ['display', 'column-gap', 'font-size', 'color', 'margin-inline-start'] },
	{ name: 'composer area', theirs: `${C} .composer-wrap`, ours: '.composer-wrap', props: ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end'] },
	{ name: 'composer column', theirs: `${C} .composer-inner`, ours: '.composer-inner', props: ['max-width'] },
	{ name: 'status line', theirs: `${C} .gen-status`, ours: '.gen-status', props: ['display', 'align-items', 'column-gap', 'font-size', 'color', 'padding-bottom', 'padding-inline-start', 'min-height'] },
	{ name: 'composer', theirs: `${C} .composer`, ours: '.composer', props: [...box, 'background-color', 'box-shadow'] },
	{ name: 'composer field', theirs: `${C} .composer textarea`, ours: '.composer textarea', props: ['min-height', 'max-height', 'padding-top', 'padding-inline-start', 'font-size', 'line-height', 'background-color', 'border-top-width'] },
	{ name: 'composer row', theirs: `${C} .composer-row`, ours: '.composer-row', props: ['display', 'align-items', 'column-gap', 'margin-top'] },
	{ name: 'thinking chip', theirs: `${C} .composer-row .chip:not([data-min])`, ours: '.composer-row .chip[aria-haspopup="menu"]', props: ['display', 'column-gap', 'height', ...box, 'color', 'font-size'] },
	{ name: 'context ring', theirs: '#ctxRing', ours: '.context-ring', props: ['width', 'height', 'display'] },
	{ name: 'context ring track', theirs: '#ctxRing svg', ours: '.context-ring svg', props: ['width', 'height', 'stroke', 'stroke-width', 'rotate'] },
	{ name: 'context ring part', theirs: '#ctxRing .part', ours: '.context-ring .part', props: ['stroke', 'stroke-linecap'] },
	{ name: 'send button', theirs: `${C} .send-btn`, ours: '.send-btn', props: ['width', 'height', 'border-top-left-radius', ...paint] },
	{ name: 'hint', theirs: `${C} .composer-hint`, ours: '.composer-hint', props: ['font-size', 'color', 'margin-top', 'display', 'justify-content', 'column-gap'] },
	{ name: 'inspector', theirs: `${C} .inspector`, ours: '.inspector', props: ['background-color', 'border-inline-start-width', 'border-inline-start-color', 'overflow-y'] },
	{ name: 'inspector content', theirs: `${C} .insp-inner`, ours: '.insp-inner', props: ['width', ...box] },
	{ name: 'inspector head', theirs: `${C} .insp-head`, ours: '.insp-head', props: ['display', 'height', 'align-items', 'justify-content', 'margin-bottom'] },
	{ name: 'inspector title', theirs: `${C} .insp-head h2`, ours: '.insp-head h2', props: ['font-size', 'margin-top', 'margin-bottom'] },
	{ name: 'inspector section', theirs: `${C} .insp-section`, ours: '.insp-section', props: ['padding-top', 'padding-bottom', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'inspector label', theirs: `${C} .insp-label`, ours: '.insp-label', props: ['display', 'font-size', 'font-weight', 'color', 'margin-bottom'] }
];

const newChatCases: FrameCase[] = [
	{ name: 'new chat', theirs: `${C} .new-chat`, ours: '.new-chat', props: ['display', 'text-align', 'padding-top'] },
	{ name: 'new chat title', theirs: `${C} .new-chat h2`, ours: '.new-chat h2', props: [...text, 'line-height', 'margin-top', 'margin-bottom'] },
	{ name: 'suggestions', theirs: `${C} .suggests`, ours: '.suggests', props: ['display', 'column-gap', 'flex-wrap', 'justify-content', 'max-width', 'margin-top'] },
	{ name: 'suggestion', theirs: `${C} .suggest`, ours: '.suggest', props: ['display', 'column-gap', ...box, ...paint, 'font-size'] }
];

const S = '#screen-settings';
const settingsCases: FrameCase[] = [
	{ name: 'panel title', theirs: `${S} [data-panel="chat"] h2`, ours: '[data-panel="chat"] h2', props: [...text, 'margin-bottom'] },
	{ name: 'panel sub', theirs: `${S} [data-panel="chat"] .page-sub`, ours: '[data-panel="chat"] .page-sub', props: ['font-size', 'color', 'line-height'] },
	{ name: 'group title', theirs: `${S} [data-panel="chat"] .sgroup-title`, ours: '[data-panel="chat"] .sgroup-title', props: [...text, 'margin-top', 'margin-bottom'] },
	{ name: 'group', theirs: `${S} [data-panel="chat"] .sgroup`, ours: '[data-panel="chat"] .sgroup', props: [...box, 'background-color'] },
	{ name: 'stacked row', theirs: `${S} [data-panel="chat"] .srow.stack-row`, ours: '[data-panel="chat"] .srow.stack-row', props: ['display', ...box] },
	{ name: 'system prompt', theirs: `${S} [data-panel="chat"] textarea`, ours: '[data-panel="chat"] textarea', props: ['min-height', ...box, 'font-size', 'line-height'] },
	{ name: 'row', theirs: `${S} [data-panel="chat"] .srow:not(.stack-row)`, ours: '[data-panel="chat"] .srow:not(.stack-row)', props: ['display', 'align-items', ...box] },
	{ name: 'row title', theirs: `${S} [data-panel="chat"] .srow-title`, ours: '[data-panel="chat"] .srow-title', props: [...text, 'color'] },
	{ name: 'row text', theirs: `${S} [data-panel="chat"] .srow-desc`, ours: '[data-panel="chat"] .srow-desc', props: ['font-size', 'color', 'line-height'] }
];

async function compare(prototype: Page, page: Page, all: FrameCase[]): Promise<string[]> {
	await page.mouse.move(0, 0);
	await prototype.mouse.move(0, 0);
	// A part that is missing in one of the pages is a difference too, reported with the others.
	const missing: string[] = [];
	const cases: FrameCase[] = [];
	for (const item of all) {
		const [theirs, ours] = [await prototype.locator(item.theirs).count(), await page.locator(item.ours).count()];
		if (theirs && ours) cases.push(item);
		else missing.push(`${item.name}: missing in ${theirs ? 'our page' : 'the prototype'}`);
	}
	const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
	const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
	return [...missing, ...compareFrame(cases, theirs, ours)];
}

// Where one element is, next to another: the styles alone do not show a part that moved. A few pixels are allowed,
// because the texts around them are not the same.
interface Spot {
	name: string;
	theirs: [string, string];
	ours: [string, string];
	measure: 'gap' | 'centers' | 'below';
}

async function distance(page: Page, [first, second]: [string, string], measure: Spot['measure']): Promise<number> {
	const a = await page.locator(first).first().boundingBox();
	const b = await page.locator(second).first().boundingBox();
	if (!a || !b) return Number.NaN;
	if (measure === 'centers') return Math.round(Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)));
	if (measure === 'below') return Math.round(b.y - (a.y + a.height));
	return Math.round(Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
}

async function compareSpots(prototype: Page, page: Page, spots: Spot[]): Promise<string[]> {
	const problems: string[] = [];
	for (const spot of spots) {
		const [theirs, ours] = [await distance(prototype, spot.theirs, spot.measure), await distance(page, spot.ours, spot.measure)];
		if (!(Math.abs(theirs - ours) <= 3)) problems.push(`${spot.name}: prototype ${theirs}px, app ${ours}px`);
	}
	return problems;
}

const chatSpots: Spot[] = [
	{ name: 'microphone next to send', measure: 'gap', theirs: [`${C} .composer-row .icon-btn:has(use[href="#i-mic"])`, `${C} .send-btn`], ours: ['.composer-row .context-ring + .icon-btn', '.send-btn'] },
	{ name: 'context ring next to the microphone', measure: 'gap', theirs: ['#ctxRing', `${C} .composer-row .icon-btn:has(use[href="#i-mic"])`], ours: ['.context-ring', '.composer-row .context-ring + .icon-btn'] },
	{ name: 'settings button at the end of the head', measure: 'centers', theirs: [`${C} .chat-head`, '#inspToggle'], ours: ['.chat-head', '.chat-head [data-toggle="inspector"]'] },
	{ name: 'list button at the start of the head', measure: 'centers', theirs: [`${C} .chat-head`, '#listToggle'], ours: ['.chat-head', '.chat-head [data-toggle="list"]'] },
	{ name: 'list under the head', measure: 'below', theirs: [`${C} .chat-head`, `${C} .conv-list`], ours: ['.chat-head', '.conv-list'] },
	{ name: 'answer under the question', measure: 'below', theirs: [`${C} .msg-user .bubble`, `${C} .msg-ai .think`], ours: ['.msg-user .bubble', '.msg-ai .think'] },
	{ name: 'context usage below the model link', measure: 'below', theirs: [`${C} .insp-model .model-link`, `${C} .insp-model .ctx-row`], ours: ['.insp-model .model-link', '.insp-model .ctx-row'] }
];
const newChatSpots: Spot[] = [
	{ name: 'mark above the title', measure: 'centers', theirs: [`${C} .new-chat .brand-mark`, `${C} .new-chat h2`], ours: ['.new-chat .brand-mark', '.new-chat h2'] },
	{ name: 'title under the mark', measure: 'below', theirs: [`${C} .new-chat .brand-mark`, `${C} .new-chat h2`], ours: ['.new-chat .brand-mark', '.new-chat h2'] }
];

const still = '*, *::before, *::after { animation: none !important; transition: none !important; }';

// The message box takes the focus when the chat opens; the prototype shows it at rest.
async function rest(page: Page) {
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

for (const theme of ['light', 'dark'] as const) {
	test(`the chat matches the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(120_000);
		await openApp(page, 'models', { theme, level: 'advanced', live: live() });
		const id = await seed(page);
		await page.goto(`/#/chat/${id}`);
		// A new address reloads the page, so the style goes in only after the screen is there.
		await expect(page.locator('.msg-ai .engine-card')).toBeVisible();
		await expect(page.locator('.conv[aria-current="true"]')).toBeVisible();
		await page.addStyleTag({ content: still });
		await rest(page);
		const prototype = await openPrototype(context, theme);
		await expect(prototype.locator(`${C} .msg-ai .engine-card`).first()).toBeVisible();
		const problems = [...(await compare(prototype, page, chatCases)), ...(await compareSpots(prototype, page, chatSpots))];

		await prototype.locator('#newChat').click();
		await expect(prototype.locator('#newChatView')).toBeVisible();
		await page.goto('/#/chat');
		await expect(page.locator('.new-chat .suggest').first()).toBeVisible();
		await page.addStyleTag({ content: still });
		await rest(page);
		problems.push(...(await compare(prototype, page, newChatCases)), ...(await compareSpots(prototype, page, newChatSpots)));
		expect(problems).toEqual([]);
	});

	test(`Settings > Chat matches the prototype, ${theme} theme`, async ({ page, context }) => {
		await openApp(page, 'settings/chat', { theme, level: 'advanced', live: live() });
		await page.addStyleTag({ content: still });
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="settings"]').click();
		await prototype.locator(`${S} .snav-item[data-spanel="chat"]`).click();
		await expect(prototype.locator(`${S} [data-panel="chat"]`)).toBeVisible();
		await expect(page.locator('[data-panel="chat"] .srow').first()).toBeVisible();
		expect(await compare(prototype, page, settingsCases)).toEqual([]);
	});
}
