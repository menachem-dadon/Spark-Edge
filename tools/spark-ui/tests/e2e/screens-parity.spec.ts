// Wave UI-3 screens next to the approved prototype: the models library, discover, downloads, the model page and the
// "Models and storage" settings. Each case reads the same element in both pages and compares the computed styles.
import { expect, test, type Page } from '@playwright/test';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';
import { openApp } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

// A loaded MoE model and a download in progress, as the prototype shows them.
function live() {
	const now = Math.floor(Date.now() / 1000);
	return {
		models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false },
		library: {
			models: [
				{ id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * GB, favorite: true, available: true, missing: false, draft_only: false, mmproj: 'C:/Models/mmproj-F16.gguf', metadata: { architecture: 'qwen3moe', expert_count: 128, expert_used_count: 8, resident_bytes: 1.6 * GB, expert_bytes: 17 * GB, params: 30e9, active_params: 3e9, supports_tools: true, supports_reasoning: true, supports_mtp: true } },
				{ id: 'gemma-3-12b', display_name: 'Gemma 3 12B', path: 'C:/Models/gemma-3-12b-it-Q4_K_M.gguf', size_bytes: 7.3 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'gemma3', params: 12e9 } }
			],
			revision: 2,
			catalog_revision: 1
		},
		metrics: {
			models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, prompt_tokens_per_second: 40, drive_bytes_per_second: 182 * MB, engine: true, paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.58, cache_committed_bytes: 2.3 * GB, cache_limit_bytes: 2.3 * GB, resident_experts: 900, bytes_read: 1 } } },
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		},
		downloads: {
			jobs: [
				{ id: 'a', url: '', filename: 'gemma-4-27b-it-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'downloading', downloaded_bytes: 9.8 * GB, total_bytes: 15.7 * GB, verified_bytes: 0, bytes_per_second: 48 * MB, verify: '', error: '', path: '', created_at: now, completed_at: null },
				{ id: 'b', url: '', filename: 'Qwen3.5-2B-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'completed', downloaded_bytes: 1.3 * GB, total_bytes: 1.3 * GB, verified_bytes: 1.3 * GB, bytes_per_second: 0, verify: 'passed', error: '', path: '', created_at: now - 60, completed_at: now - 30 }
			],
			directory: 'C:/Models'
		}
	};
}

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-family', 'font-size', 'font-weight'];

const M = '#screen-models';
const libraryCases: FrameCase[] = [
	{ name: 'page head', theirs: `${M} > .page-top`, ours: '.page > .page-top', props: ['position', 'z-index', 'overflow-y', 'scrollbar-gutter'] },
	{ name: 'page head inner', theirs: `${M} > .page-top > .page-inner`, ours: '.page > .page-top > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-inline-end', 'padding-bottom'] },
	{ name: 'page body', theirs: `${M} > .page-scroll`, ours: '.page > .page-scroll', props: ['overflow-y', 'scrollbar-gutter'] },
	{ name: 'page body inner', theirs: `${M} > .page-scroll > .page-inner`, ours: '.page > .page-scroll > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-inline-end', 'padding-bottom'] },
	{ name: 'page head', theirs: `${M} .page-head`, ours: '.page .page-head', props: ['display', 'align-items', 'justify-content', 'column-gap', 'margin-bottom'] },
	{ name: 'page title', theirs: `${M} .page-title`, ours: '.page .page-title', props: [...text, 'line-height', 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'page sub', theirs: `${M} .page-sub`, ours: '.page .page-sub', props: ['font-size', 'color', 'margin-top', 'line-height'] },
	{ name: 'head actions', theirs: `${M} .head-actions`, ours: '.page .head-actions', props: ['display', 'column-gap'] },
	{ name: 'tabs row', theirs: `${M} .tabs-row`, ours: '.page .tabs-row', props: ['display', 'margin-top', 'margin-bottom'] },
	{ name: 'tab list', theirs: `${M} [role="tablist"]`, ours: '.page [role="tablist"]', props: ['display', ...box, 'background-color', 'column-gap', 'height'] },
	{ name: 'chosen tab', theirs: `${M} [role="tab"][aria-selected="true"]`, ours: '.page [role="tab"][aria-selected="true"]', props: ['height', ...box, ...paint, ...text, 'box-shadow', 'text-decoration-line', 'column-gap'] },
	{ name: 'other tab', theirs: `${M} [role="tab"][aria-selected="false"]`, ours: '.page [role="tab"][aria-selected="false"]', props: ['height', ...paint, ...text, 'box-shadow', 'text-decoration-line'] },
	{ name: 'tab count', theirs: `${M} [role="tab"] .count`, ours: '.page [role="tab"] .count', props: ['min-width', 'height', ...box, ...paint, 'font-size', 'font-weight', 'margin-inline-start'] },
	{ name: 'toolbar', theirs: `${M} [data-tabpanel="library"] .toolbar`, ours: '#models-panel .toolbar', props: ['display', 'align-items', 'column-gap', 'row-gap', 'flex-wrap', 'margin-bottom'] },
	{ name: 'toolbar end', theirs: `${M} [data-tabpanel="library"] .toolbar .end`, ours: '#models-panel .toolbar .end', props: ['display', 'align-items', 'column-gap', 'margin-inline-start'] },
	{ name: 'categories', theirs: `${M} .kinds`, ours: '#models-panel .kinds', props: ['display', 'align-items', 'justify-content', 'height', 'margin-top', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'category names', theirs: `${M} .kinds .seg`, ours: '#models-panel .kinds .seg', props: ['display', 'column-gap', 'height', ...box, 'background-color', 'margin-bottom'] },
	{ name: 'chosen category', theirs: `${M} .kinds [aria-pressed="true"]`, ours: '#models-panel .kinds [aria-pressed="true"]', props: ['height', ...box, ...paint, ...text, 'box-shadow', 'column-gap'] },
	{ name: 'other category', theirs: `${M} .kinds [aria-pressed="false"]`, ours: '#models-panel .kinds [aria-pressed="false"]', props: ['height', ...box, ...paint, ...text, 'box-shadow'] },
	{ name: 'library search', theirs: `${M} .kinds .search`, ours: '#models-panel .kinds .search', props: ['width', 'margin-bottom'] },
	{ name: 'library search field', theirs: `${M} .kinds .search .field`, ours: '#models-panel .kinds .search .field', props: ['height', ...box, 'font-size'] },
	{ name: 'chosen filter', theirs: `${M} .filter[aria-pressed="true"]`, ours: '#models-panel .filter[aria-pressed="true"]', props: ['height', ...box, ...paint, ...text, 'column-gap'] },
	{ name: 'other filter', theirs: `${M} .filter[aria-pressed="false"]`, ours: '#models-panel .filter[aria-pressed="false"]', props: ['height', ...box, ...paint, ...text] },
	{ name: 'sort', theirs: `${M} .toolbar select`, ours: '#models-panel .toolbar select', props: ['height', 'min-width', 'font-size'] },
	{ name: 'model list', theirs: `${M} [data-tabpanel="library"] .model-list`, ours: '#models-panel .model-list', props: ['display', 'row-gap'] },
	{ name: 'model row', theirs: `${M} .mrow`, ours: '#models-panel .mrow', props: ['display', 'grid-template-columns', 'align-items', 'column-gap', ...box, 'background-color', 'min-height'] },
	{ name: 'tile', theirs: `${M} .mrow .hex-tile`, ours: '#models-panel .mrow .hex-tile', props: ['width', 'height', ...text, ...paint, 'background-image', 'clip-path'] },
	{ name: 'model name', theirs: `${M} .mrow .mname`, ours: '#models-panel .mrow .mname', props: ['display', 'align-items', 'column-gap', 'font-size', 'font-weight'] },
	{ name: 'name link', theirs: `${M} .mrow .row-link`, ours: '#models-panel .mrow .row-link', props: [...paint, ...text, 'text-decoration-line', 'cursor'] },
	{ name: 'tags', theirs: `${M} .mrow .mtags`, ours: '#models-panel .mrow .mtags', props: ['display', 'column-gap', 'row-gap', 'margin-top', 'flex-wrap'] },
	{ name: 'tag', theirs: `${M} .mrow .tag`, ours: '#models-panel .mrow .tag', props: [...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'capabilities', theirs: `${M} .mrow .caps`, ours: '#models-panel .mrow .caps', props: ['display', 'column-gap', 'color'] },
	{ name: 'capability', theirs: `${M} .mrow .cap.tools`, ours: '#models-panel .mrow .cap.tools', props: ['display', 'width', 'height', 'color', 'background-color'] },
	{ name: 'fit', theirs: `${M} .mrow .fit`, ours: '#models-panel .mrow .fit', props: ['display', 'row-gap', 'flex-direction'] },
	{ name: 'fit bar', theirs: `${M} .mrow .mem`, ours: '#models-panel .mrow .mem', props: ['display', 'height', 'align-items'] },
	{ name: 'fit bar room', theirs: `${M} .mrow .mem .room`, ours: '#models-panel .mrow .mem .room', props: ['height', 'border-start-start-radius', 'background-color', 'overflow-x'] },
	{ name: 'fit bar line', theirs: `${M} .mrow .mem .line`, ours: '#models-panel .mrow .mem .line', props: ['width', 'height', 'background-color'] },
	{ name: 'fit bar plan', theirs: `${M} .mrow .mem .plan.ram`, ours: '#models-panel .mrow .mem .plan.ram', props: ['background-color', 'box-shadow'] },
	{ name: 'fit bar drive', theirs: `${M} .mrow .mem .past.ssd.full`, ours: '#models-panel .mrow .mem .past.ssd.full', props: ['height', 'background-image'] },
	{ name: 'fit label', theirs: `${M} .mrow .fit-tag.ssd`, ours: '#models-panel .mrow .fit-tag.ssd', props: ['display', 'align-items', 'column-gap', 'height', 'font-size', 'font-weight', 'color', 'background-color'] },
	{ name: 'live state', theirs: `${M} .mrow .pill-live`, ours: '#models-panel .mrow .pill-live', props: ['display', 'height', ...box, ...paint, 'font-size', 'font-weight', 'column-gap'] },
	{ name: 'row actions', theirs: `${M} .mrow .mrow-actions`, ours: '#models-panel .mrow .mrow-actions', props: ['display', 'column-gap', 'justify-content'] },
	{ name: 'favorite', theirs: `${M} .mrow .star-btn.on`, ours: '#models-panel .mrow .star-btn.on', props: ['color'] },
	{ name: 'not favorite', theirs: `${M} .mrow .star-btn:not(.on)`, ours: '#models-panel .mrow .star-btn:not(.on)', props: ['color'] }
];

// Wave UI-8.4 changed the discover screen on purpose: one box for search, a repository or a link, and one menu of
// quantizations in each card. The card itself keeps the look of the prototype.
const discoverCases: FrameCase[] = [
	{ name: 'result', theirs: `${M} .result`, ours: '#models-panel .result', props: ['display', 'grid-template-columns', 'align-items', 'column-gap', ...box, 'background-color'] }
];

const downloadsCases: FrameCase[] = [
	{ name: 'download list', theirs: `${M} [data-tabpanel="downloads"] .model-list`, ours: '#models-panel .model-list', props: ['margin-top', 'display', 'row-gap'] },
	{ name: 'download row', theirs: `${M} .dl-row`, ours: '#models-panel .dl-row', props: ['display', 'grid-template-columns', 'align-items', 'column-gap', ...box, 'background-color'] },
	{ name: 'download quant', theirs: `${M} .dl-row .mname .tag`, ours: '#models-panel .dl-row .mname .tag', props: ['font-weight', 'font-size'] },
	{ name: 'progress', theirs: `${M} .dl-row .progress`, ours: '#models-panel .dl-row .progress', props: ['height', 'border-top-left-radius', 'background-color', 'margin-top', 'overflow-x'] },
	{ name: 'progress bar', theirs: `${M} .dl-row .progress i`, ours: '#models-panel .dl-row .progress i', props: ['height', 'background-color', 'background-image', 'border-top-left-radius'] },
	{ name: 'progress text', theirs: `${M} .dl-row .prog-meta`, ours: '#models-panel .dl-row .prog-meta', props: ['display', 'justify-content', 'font-size', 'color', 'margin-top'] }
];

const P = '#screen-model';
const pageCases: FrameCase[] = [
	{ name: 'back arrow', theirs: `${P} .mhead .back-link`, ours: '.page .mhead .back-link', props: ['width', 'height', 'border-top-left-radius', 'color', 'margin-top', 'margin-inline-end'] },
	{ name: 'back arrow icon', theirs: `${P} .mhead .back-link svg`, ours: '.page .mhead .back-link svg', props: ['width', 'height', 'transform'] },
	{ name: 'model page body', theirs: `${P} .page-scroll > .page-inner`, ours: '.page .page-scroll > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'model head', theirs: `${P} .mhead`, ours: '.page .mhead', props: ['display', 'align-items', 'column-gap', 'margin-bottom'] },
	{ name: 'large tile', theirs: `${P} .hex-tile.lg`, ours: '.page .hex-tile.lg', props: ['width', 'height', 'font-size', ...paint, 'background-image'] },
	{ name: 'title', theirs: `${P} h1.page-title`, ours: '.page h1.page-title', props: ['display', 'align-items', 'column-gap', ...text] },
	{ name: 'path', theirs: `${P} .path-chip`, ours: '.page .path-chip', props: ['display', 'align-items', 'justify-content', 'column-gap', ...box, ...paint, 'font-family', 'font-size', 'height', 'width'] },
	{ name: 'three cards', theirs: `${P} .floor`, ours: '.page .floor', props: ['display', 'grid-template-columns', 'column-gap', 'row-gap'] },
	{ name: 'state of the model', theirs: `${P} .mhead .pill`, ours: '.page .mhead .pill', props: ['height', ...box, ...paint, ...text] },
	{ name: 'abilities card', theirs: `${P} .abilities`, ours: '.page .abilities', props: ['display', 'flex-direction', ...box, 'background-color'] },
	{ name: 'abilities line', theirs: `${P} .abilities .short`, ours: '.page .abilities .short', props: ['font-size', 'line-height', 'color', 'margin-top', 'margin-bottom'] },
	{ name: 'ability', theirs: `${P} .abilities li`, ours: '.page .abilities li', props: ['display', 'align-items', 'column-gap', 'font-size', 'line-height', 'height'] },
	{ name: 'ability sign', theirs: `${P} .abilities .cap.tools`, ours: '.page .abilities .cap.tools', props: ['width', 'height', ...paint, 'border-top-left-radius'] },
	{ name: 'facts', theirs: `${P} .abilities .kv`, ours: '.page .abilities .kv', props: ['display', 'row-gap', 'margin-top', 'padding-top', 'border-top-width', 'border-top-color'] },
	{ name: 'group title', theirs: `${P} .sgroup-title`, ours: '.page .sgroup-title', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'folded line', theirs: `${P} .folded > .line`, ours: '.page .folded > .line', props: ['display', 'align-items', 'column-gap', 'height'] },
	{ name: 'folded title', theirs: `${P} .folded h3 button`, ours: '.page .folded h3 button', props: ['display', 'height', ...box, ...paint, 'font-size', 'column-gap'] },
	{ name: 'folded arrow', theirs: `${P} .folded h3 button svg`, ours: '.page .folded h3 button svg', props: ['width', 'height', 'rotate', 'color'] },
	{ name: 'folded note', theirs: `${P} .folded .note`, ours: '.page .folded .note', props: ['font-size', 'font-weight', 'color'] },
	{ name: 'small fit', theirs: `${P} .folded .mini`, ours: '.page .folded .mini', props: ['display', 'width', 'row-gap', 'font-size', 'color'] },
	{ name: 'fit card', theirs: `${P} #fitCard`, ours: '.page .side .card.fit-card', props: [...box, 'background-color'] },
	{ name: 'card title', theirs: `${P} #fitCard h3`, ours: '.page .side .card.fit-card h3', props: [...text, 'margin-top', 'margin-bottom', 'display', 'column-gap'] },
	{ name: 'large fit bar', theirs: `${P} .mem.lg`, ours: '.page .side .mem.lg', props: ['height', 'display'] },
	{ name: 'large fit bar room', theirs: `${P} .mem.lg .room`, ours: '.page .side .mem.lg .room', props: ['height', 'background-color'] },
	{ name: 'legend', theirs: `${P} .legend`, ours: '.page .side .legend', props: ['display', 'row-gap', 'margin-top', 'font-size'] },
	{ name: 'legend swatch', theirs: `${P} .legend .sw.ram`, ours: '.page .side .legend .sw.ram', props: ['width', 'height', 'border-top-left-radius', 'background-color'] },
	{ name: 'verdict', theirs: `${P} .verdict`, ours: '.page .side .verdict', props: ['display', 'column-gap', 'margin-top', ...box, ...paint, 'font-size', 'line-height'] },
	{ name: 'state rows', theirs: `${P} #stateCard .kv`, ours: '.page .side .kv', props: ['display', 'row-gap', 'font-size'] },
	{ name: 'state row', theirs: `${P} #stateCard .kv > div`, ours: '.page .side .kv > div', props: ['display', 'justify-content', 'column-gap'] },
	{ name: 'state key', theirs: `${P} #stateCard .kv .k`, ours: '.page .side .kv .k', props: ['color'] },
	{ name: 'live dot', theirs: `${P} #stateCard .live-dot`, ours: '.page .side .live-dot', props: ['width', 'height', 'background-color', 'border-top-left-radius'] }
];

const S = '#screen-settings';
const settingsCases: FrameCase[] = [
	{ name: 'settings grid', theirs: `${S} .settings`, ours: '.settings', props: ['display', 'grid-template-columns', 'height'] },
	{ name: 'topics', theirs: `${S} .snav`, ours: '.snav', props: [...box, 'border-inline-end-width', 'border-inline-end-color', 'overflow-y'] },
	{ name: 'topics title', theirs: `${S} .snav .page-title`, ours: '.snav .page-title', props: [...text, 'margin-top', 'margin-bottom', 'margin-inline-start'] },
	{ name: 'topics search', theirs: `${S} .snav .search`, ours: '.snav .search', props: ['margin-bottom', 'margin-inline-start', 'display'] },
	{ name: 'topics search field', theirs: `${S} .snav .search .field`, ours: '.snav .search .field', props: ['width', 'height', 'display'] },
	{ name: 'topic', theirs: `${S} .snav-item:not([aria-current])`, ours: '.snav-item:not([aria-current])', props: ['display', 'align-items', 'column-gap', 'width', 'height', ...box, ...paint, 'font-size', 'font-weight', 'text-decoration-line'] },
	{ name: 'current topic', theirs: `${S} .snav-item[aria-current="page"]`, ours: '.snav-item[aria-current="page"]', props: [...paint, 'font-weight'] },
	{ name: 'current topic mark', theirs: `${S} .snav-item[aria-current="page"]`, ours: '.snav-item[aria-current="page"]', pseudo: '::before', props: ['position', 'width', 'height', 'inset-inline-start', 'top', 'translate', 'border-top-left-radius', 'background-color'] },
	{ name: 'current topic icon', theirs: `${S} .snav-item[aria-current="page"] svg`, ours: '.snav-item[aria-current="page"] svg', props: ['width', 'height', 'color'] },
	{ name: 'panel', theirs: `${S} .spanel`, ours: '.spanel', props: ['overflow-y'] },
	{ name: 'panel content', theirs: `${S} [data-panel="storage"]`, ours: '.spanel-inner', props: ['max-width', ...box] },
	{ name: 'panel title', theirs: `${S} [data-panel="storage"] h2`, ours: '.spanel-inner h2', props: [...text, 'line-height', 'margin-top', 'margin-bottom'] },
	{ name: 'drive card', theirs: `${S} [data-panel="storage"] .card`, ours: '.spanel-inner .card', props: ['margin-top', ...box, 'background-color'] },
	{ name: 'drive title', theirs: `${S} [data-panel="storage"] .card h3`, ours: '.spanel-inner .card h3', props: [...text, 'margin-top', 'margin-bottom'] },
	{ name: 'drive rows', theirs: `${S} [data-panel="storage"] .kv-rows`, ours: '.spanel-inner .kv-rows', props: ['display', 'row-gap'] },
	{ name: 'drive row', theirs: `${S} [data-panel="storage"] .range-row`, ours: '.spanel-inner .range-row', props: ['display', 'justify-content', 'font-size', 'margin-bottom', 'color'] },
	{ name: 'drive value', theirs: `${S} [data-panel="storage"] .range-row output`, ours: '.spanel-inner .range-row output', props: ['font-weight', 'color', 'font-family'] },
	{ name: 'meter', theirs: `${S} [data-panel="storage"] .meter`, ours: '.spanel-inner .meter', props: ['height', 'border-top-left-radius', 'background-color', 'overflow-x'] },
	{ name: 'meter fill', theirs: `${S} [data-panel="storage"] .meter i`, ours: '.spanel-inner .meter i', props: ['height', 'background-color', 'background-image', 'border-top-left-radius'] },
	{ name: 'free space', theirs: `${S} [data-panel="storage"] .card > .muted`, ours: '.spanel-inner .card > .muted', props: ['font-size', 'margin-top', 'color'] },
	{ name: 'group title', theirs: `${S} [data-panel="storage"] .sgroup-title`, ours: '.spanel-inner .sgroup-title', props: [...text, 'margin-top', 'margin-bottom', 'display', 'align-items'] },
	{ name: 'folder path', theirs: `${S} [data-panel="storage"] .srow-title .mono-in`, ours: '.spanel-inner .srow-title .mono-in', props: ['font-family', 'font-size', 'direction', 'unicode-bidi'] },
	{ name: 'download folder', theirs: `${S} [data-panel="storage"] .srow-desc .mono-in`, ours: '.spanel-inner .srow-desc .mono-in', props: ['font-family', 'font-size', 'direction'] },
	{ name: 'token', theirs: `${S} [data-panel="storage"] input[type="password"]`, ours: '.spanel-inner input[type="password"]', props: ['width', 'height', 'font-family', 'font-size', 'direction'] },
	{ name: 'cache meter', theirs: `${S} [data-panel="storage"] .srow .meter`, ours: '.spanel-inner .srow .meter', props: ['margin-top', 'max-width', 'height'] }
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
	test(`the models library, discover and downloads match the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(120_000);
		// The app first: opening it writes to the shared browser storage, and the prototype then returns to its chat screen.
		await openApp(page, 'models', { theme, level: 'advanced', live: live() });
		await page.addStyleTag({ content: still });
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="models"]').click();
		await expect(prototype.locator('#screen-models')).toBeVisible();
		await expect(page.locator('#models-panel .mrow .pill-live')).toBeVisible();
		const problems = await compare(prototype, page, libraryCases);

		await prototype.locator(`${M} [data-tab="discover"]`).click();
		await page.goto('/#/discover');
		await page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ }).fill('qwen4');
		await expect(page.locator('.result .works').first()).toBeVisible();
		problems.push(...(await compare(prototype, page, discoverCases)));

		await prototype.locator(`${M} [data-tab="downloads"]`).click();
		await page.goto('/#/discover/downloads');
		await expect(page.locator('.dl-row')).toHaveCount(1);
		problems.push(...(await compare(prototype, page, downloadsCases)));
		expect(problems).toEqual([]);
	});

	test(`the model page matches the prototype, ${theme} theme`, async ({ page, context }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { theme, level: 'advanced', live: live() });
		await page.addStyleTag({ content: still });
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="models"]').click();
		await prototype.locator(`${M} .row-link[data-go="model"]`).first().click();
		await expect(prototype.locator(P)).toBeVisible();
		await expect(page.locator('.side .live-dot')).toBeVisible();
		expect(await compare(prototype, page, pageCases)).toEqual([]);
	});

	test(`the models and storage settings match the prototype, ${theme} theme`, async ({ page, context }) => {
		await openApp(page, 'settings/storage', { theme, level: 'advanced', live: live() });
		await page.addStyleTag({ content: still });
		const prototype = await openPrototype(context, theme);
		await prototype.locator('.nav-item[data-go="settings"]').click();
		await prototype.locator(`${S} .snav-item[data-spanel="storage"]`).click();
		await expect(prototype.locator(`${S} [data-panel="storage"]`)).toBeVisible();
		await expect(page.locator('.spanel-inner .srow-title .mono-in')).toBeVisible();
		expect(await compare(prototype, page, settingsCases)).toEqual([]);
	});
}
