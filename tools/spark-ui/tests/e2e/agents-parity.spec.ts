// Wave UI-6 next to the approved prototype: the Agents screen with its window, the Server screen, and the three tabs of Activity.
import { expect, test, type Page } from '@playwright/test';
import { connections, open } from './agents-helpers';
import { compareFrame, openPrototype, readFrame, type FrameCase } from './compare';

const box = ['padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color'];
const paint = ['background-color', 'color'];
const text = ['font-family', 'font-size', 'font-weight'];
const flex = ['display', 'align-items', 'column-gap'];
const still = '*, *::before, *::after { animation: none !important; transition: none !important; }';

const AG = '#screen-agents';
const SV = '#screen-server';
const AC = '#screen-activity';

// A page with two columns that stay side by side (the server screen): each column scrolls by itself.
const columns = (screen: string): FrameCase[] => [
	{ name: 'page body inner', theirs: `${screen} .page-split > .page-inner`, ours: '.page .page-split > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'main column', theirs: `${screen} .mcol`, ours: '.page .mcol', props: ['overflow-y', 'scrollbar-gutter', ...box] },
	{ name: 'side column', theirs: `${screen} .side-col`, ours: '.page .side-col', props: ['overflow-y', 'scrollbar-gutter', ...box] }
];
const head = (screen: string): FrameCase[] => [
	{ name: 'page head', theirs: `${screen} > .page-top`, ours: '.page > .page-top', props: ['position', 'z-index', 'overflow-y', 'scrollbar-gutter'] },
	{ name: 'page head inner', theirs: `${screen} > .page-top > .page-inner`, ours: '.page > .page-top > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'page body', theirs: `${screen} > .page-scroll`, ours: '.page > .page-scroll', props: ['overflow-y', 'scrollbar-gutter'] },
	{ name: 'page body inner', theirs: `${screen} > .page-scroll > .page-inner`, ours: '.page > .page-scroll > .page-inner', props: ['max-width', 'padding-top', 'padding-inline-start', 'padding-bottom'] },
	{ name: 'page title', theirs: `${screen} .page-title`, ours: '.page .page-title', props: [...text, 'line-height', 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'page sub', theirs: `${screen} .page-sub`, ours: '.page .page-sub', props: [...text, 'color', 'margin-top'] },
	{ name: 'head actions', theirs: `${screen} .head-actions`, ours: '.page .head-actions', props: flex },
	{ name: 'head button', theirs: `${screen} .head-actions .btn`, ours: '.page .head-actions .btn', props: ['height', ...box, ...paint, ...text] }
];
const tabs = (screen: string): FrameCase[] => [
	{ name: 'tabs row', theirs: `${screen} .tabs-row`, ours: '.page .tabs-row', props: [...flex, 'justify-content', 'margin-top', 'margin-bottom'] },
	{ name: 'tab list', theirs: `${screen} [role="tablist"]`, ours: '.page [role="tablist"]', props: ['display', 'height', ...box, 'background-color', 'column-gap'] },
	{ name: 'chosen tab', theirs: `${screen} [role="tab"][aria-selected="true"]`, ours: '.page [role="tab"][aria-selected="true"]', props: ['height', ...box, ...paint, ...text, 'box-shadow', 'text-decoration-line'] }
];
const table = (theirs: string, ours: string): FrameCase[] => [
	{ name: 'table card', theirs: `${theirs} .table-card`, ours: `${ours} .table-card`, props: [...box, 'background-color', 'overflow-x'] },
	{ name: 'table head', theirs: `${theirs} .tbl thead th`, ours: `${ours} .tbl thead th`, props: [...box, ...paint, ...text, 'text-align', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'table cell', theirs: `${theirs} .tbl tbody td`, ours: `${ours} .tbl tbody td`, props: [...box, ...text, 'color', 'vertical-align', 'border-bottom-width', 'border-bottom-color'] }
];

const agentCases: FrameCase[] = [
	...head(AG),
	...tabs(AG),
	{ name: 'tab count', theirs: `${AG} [role="tab"] .count`, ours: '.page [role="tab"] .count', props: ['min-width', 'height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'section title', theirs: `${AG} .section-title`, ours: '#agents-panel .section-title', props: [...text, 'margin-top', 'margin-bottom', 'margin-inline-start', 'color'] },
	{ name: 'cards', theirs: `${AG} .cards`, ours: '#agents-panel .cards', props: ['display', 'column-gap', 'row-gap', 'grid-template-columns'] },
	{ name: 'card', theirs: `${AG} .acard`, ours: '#agents-panel .acard', props: [...box, 'background-color', 'display', 'row-gap', 'width', 'height'] },
	{ name: 'card head', theirs: `${AG} .acard-head`, ours: '#agents-panel .acard-head', props: flex },
	{ name: 'installed tile', theirs: `${AG} .app-tile`, ours: '#agents-panel .app-tile', props: ['width', 'height', 'border-top-left-radius', 'background-image', 'color', 'font-weight', 'font-size'] },
	{ name: 'missing tile', theirs: `${AG} .app-tile:not(.on)`, ours: '#agents-panel .app-tile:not(.on)', props: ['width', 'height', 'border-top-left-radius', 'border-top-color', ...paint] },
	{ name: 'card name', theirs: `${AG} .acard-name`, ours: '#agents-panel .acard-name', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'card meta', theirs: `${AG} .acard-meta`, ours: '#agents-panel .acard-meta', props: ['font-size', 'color'] },
	{ name: 'card text', theirs: `${AG} .acard .desc`, ours: '#agents-panel .acard .desc', props: ['font-size', 'color', 'line-height', 'margin-top', 'margin-bottom'] },
	{ name: 'card foot', theirs: `${AG} .acard-foot`, ours: '#agents-panel .acard-foot', props: [...flex, 'margin-top'] },
	{ name: 'connect', theirs: `${AG} .acard-foot .btn-primary`, ours: '#agents-panel .acard-foot .btn-primary', props: ['height', ...box, ...paint, ...text] },
	{ name: 'install', theirs: `${AG} .acard-foot a.btn`, ours: '#agents-panel .acard-foot a.btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'connected', theirs: `${AG} .acard-foot .pill-info`, ours: '#agents-panel .acard-foot .pill-info', props: ['height', ...box, ...paint, 'font-size', 'font-weight'] },
	...['pill-live', 'pill-warn', 'pill-info', 'pill-off'].map((pill) => ({ name: pill, theirs: `${AG} .acard-head .${pill}`, ours: `#agents-panel .acard-head .${pill}`, props: ['height', ...box, ...paint, 'font-size', 'font-weight'] })),
	{ name: 'another program', theirs: `${AG} .acard.dashed`, ours: '#agents-panel .acard.dashed', props: [...box, 'border-top-style', 'background-color'] }
];
const savedCases: FrameCase[] = [
	...table(`${AG} [data-tabpanel="saved"]`, '#agents-panel'),
	{ name: 'saved actions', theirs: `${AG} [data-tabpanel="saved"] .inline-actions`, ours: '#agents-panel .inline-actions', props: flex },
	{ name: 'saved folder', theirs: `${AG} [data-tabpanel="saved"] .mono`, ours: '#agents-panel .mono', props: ['font-family', 'font-size', 'direction'] },
	{ name: 'saved note', theirs: `${AG} [data-tabpanel="saved"] .callout`, ours: '#agents-panel .callout', props: [...flex, 'margin-top', ...box, ...paint, 'font-size', 'line-height'] }
];

const SH = '#agentWindow';
const windowCases: FrameCase[] = [
	{ name: 'window', theirs: `${SH} .window`, ours: '.window', props: ['width', 'max-width', ...box, 'background-color', 'box-shadow', 'display'] },
	{ name: 'window head', theirs: `${SH} .window-head`, ours: '.window .window-head', props: [...flex, 'padding-top', 'padding-inline-start'] },
	{ name: 'window tile', theirs: `${SH} .app-tile`, ours: '.window .app-tile', props: ['width', 'height', 'background-image', 'color', 'font-weight'] },
	{ name: 'window title', theirs: `${SH} h2`, ours: '.window h2', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'window body', theirs: `${SH} .window-body`, ours: '.window .window-body', props: ['display', 'row-gap', 'padding-top', 'padding-bottom', 'padding-inline-start', 'overflow-y'] },
	{ name: 'window foot', theirs: `${SH} .window-foot`, ours: '.window .window-foot', props: ['display', 'column-gap', 'justify-content', 'padding-top', 'padding-inline-start', 'border-top-width'] },
	{ name: 'steps', theirs: `${SH} .wsteps`, ours: '.window .wsteps', props: ['display', 'column-gap', 'margin-top', 'margin-bottom', 'padding-inline-start', 'list-style-type'] },
	{ name: 'step now', theirs: `${SH} .wsteps .now`, ours: '.window .wsteps .now', props: ['display', 'row-gap', 'font-size', 'font-weight', 'color', 'width'] },
	{ name: 'step now line', theirs: `${SH} .wsteps .now`, ours: '.window .wsteps .now', pseudo: '::before', props: ['height', 'border-top-left-radius', 'background-color'] },
	{ name: 'next step line', theirs: `${SH} .wsteps li:last-child`, ours: '.window .wsteps li:last-child', pseudo: '::before', props: ['height', 'background-color'] }
];
const modelStep: FrameCase[] = [
	{ name: 'fields', theirs: `${SH} [data-step="1"]`, ours: '.window [data-step="model"]', props: ['display', 'row-gap', 'margin-top'] },
	{ name: 'label', theirs: `${SH} .lbl`, ours: '.window .lbl', props: [...text, 'color'] },
	{ name: 'model hint', theirs: `${SH} .hint`, ours: '.window .hint', props: ['font-size', 'color', 'line-height'] },
	{ name: 'memory bar', theirs: `${SH} .tier`, ours: '.window .tier', props: ['display', 'height', 'border-top-left-radius', 'background-color', 'column-gap'] },
	{ name: 'in memory', theirs: `${SH} .tier .ram`, ours: '.window .tier .ram', props: ['background-color'] },
	{ name: 'from the drive', theirs: `${SH} .tier .ssd`, ours: '.window .tier .ssd', props: ['background-image'] },
	{ name: 'legend', theirs: `${SH} .legend-row`, ours: '.window .legend-row', props: ['display', 'column-gap', 'margin-top', 'font-size', 'color'] },
	{ name: 'favorites', theirs: `${SH} .check`, ours: '.window .check', props: [...flex, 'font-size', 'line-height'] },
	{ name: 'experimental', theirs: `${SH} #agExp`, ours: '.window .callout', props: [...flex, ...box, ...paint, 'font-size', 'line-height'] }
];
const folderStep: FrameCase[] = [
	{ name: 'folder row', theirs: `${SH} .input-row`, ours: '.window .input-row', props: flex },
	{ name: 'folder field', theirs: `${SH} #agFolder`, ours: '.window .input-row .field', props: ['height', ...box, ...paint, 'font-family', 'font-size', 'direction'] },
	{ name: 'folder pick', theirs: `${SH} .input-row .btn`, ours: '.window .input-row .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'folder note', theirs: `${SH} [data-step="2"] .callout`, ours: '.window .callout', props: [...flex, ...box, ...paint, 'font-size'] }
];
const endStep: FrameCase[] = [
	{ name: 'files', theirs: `${SH} .codeblock`, ours: '.window .codeblock', props: [...box, 'background-color', 'direction', 'margin-top', 'overflow-x'] },
	{ name: 'files head', theirs: `${SH} .codeblock-head`, ours: '.window .codeblock-head', props: [...flex, 'justify-content', ...box, ...paint, 'font-size', 'border-bottom-width'] },
	{ name: 'file tabs', theirs: `${SH} .file-tabs`, ours: '.window .file-tabs', props: ['display', 'column-gap'] },
	{ name: 'chosen file', theirs: `${SH} .file-tabs [aria-selected="true"]`, ours: '.window .file-tabs [aria-pressed="true"]', props: [...box, ...paint, ...text] },
	{ name: 'other file', theirs: `${SH} .file-tabs [aria-selected="false"]`, ours: '.window .file-tabs [aria-pressed="false"]', props: [...paint, ...text] },
	{ name: 'file text', theirs: `${SH} pre`, ours: '.window pre', props: ['font-family', 'font-size', 'line-height', 'padding-top', 'padding-left', 'margin-top', 'color'] },
	{ name: 'test row', theirs: `${SH} .inline-actions`, ours: '.window .inline-actions', props: flex },
	{ name: 'test button', theirs: `${SH} #agTest`, ours: '.window .inline-actions .btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'test result', theirs: `${SH} #agResult`, ours: '.window .callout.ok', props: [...flex, ...box, ...paint, 'font-size', 'line-height'] }
];

const serverCases: FrameCase[] = [
	...head(SV).filter((item) => !item.name.startsWith('page body')),
	...columns(SV),
	{ name: 'columns', theirs: `${SV} .mgrid`, ours: '.page .mgrid', props: ['display', 'column-gap', 'align-items', 'margin-top', 'grid-template-columns'] },
	{ name: 'state card', theirs: `${SV} .mgrid .card`, ours: '.page .mgrid .card', props: [...box, 'background-color'] },
	{ name: 'state', theirs: `${SV} .hero-status`, ours: '.page .hero-status', props: flex },
	{ name: 'state icon', theirs: `${SV} .big-icon`, ours: '.page .big-icon', props: ['width', 'height', 'border-top-left-radius', ...paint] },
	{ name: 'state title', theirs: `${SV} .hero-status h2`, ours: '.page .hero-status h2', props: [...text, 'line-height', 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'state text', theirs: `${SV} .hero-status .muted`, ours: '.page .hero-status .muted', props: ['font-size', 'color'] },
	{ name: 'numbers', theirs: `${SV} .stat-row`, ours: '.page .stat-row', props: ['display', 'column-gap', 'margin-top', 'grid-template-columns'] },
	{ name: 'number', theirs: `${SV} .stat`, ours: '.page .stat', props: [...box, 'background-color'] },
	{ name: 'number name', theirs: `${SV} .stat .k`, ours: '.page .stat .k', props: ['font-size', 'color'] },
	{ name: 'number value', theirs: `${SV} .stat .v`, ours: '.page .stat .v', props: ['font-size', 'font-weight', 'color', 'margin-top'] },
	{ name: 'number of', theirs: `${SV} .stat small`, ours: '.page .stat small', props: ['font-size', 'font-weight', 'color'] },
	{ name: 'group title', theirs: `${SV} .sgroup-title`, ours: '.page .sgroup-title', props: [...text, 'margin-top', 'margin-bottom', 'margin-inline-start', 'color', 'line-height'] },
	{ name: 'samples title', theirs: `${SV} .sgroup-title:has(+ .card)`, ours: '.page .sgroup-title:has(+ .card)', props: [...text, 'margin-top', 'margin-bottom', 'margin-inline-start', 'color', 'line-height'] },
	{ name: 'group', theirs: `${SV} .sgroup`, ours: '.page .sgroup', props: [...box, 'background-color', 'overflow-x'] },
	{ name: 'address', theirs: `${SV} .ep`, ours: '.page .ep', props: [...flex, ...box, 'grid-template-columns', 'height'] },
	{ name: 'second address', theirs: `${SV} .ep + .ep`, ours: '.page .ep + .ep', props: ['border-top-width', 'border-top-color'] },
	{ name: 'address name', theirs: `${SV} .epn`, ours: '.page .epn', props: ['font-size', 'font-weight', 'color'] },
	{ name: 'address about', theirs: `${SV} .epd`, ours: '.page .epd', props: ['font-size', 'color'] },
	{ name: 'address text', theirs: `${SV} .url`, ours: '.page .url', props: [...box, ...paint, 'font-family', 'font-size', 'direction', 'overflow-x'] },
	{ name: 'address copy', theirs: `${SV} .ep .icon-btn`, ours: '.page .ep .icon-btn', props: ['height', ...box, ...paint, ...text] },
	{ name: 'samples', theirs: `${SV} .card:has(.codeblock)`, ours: '.page .card:has(.codeblock)', props: [...box, 'background-color'] },
	{ name: 'sample languages', theirs: `${SV} .card .seg`, ours: '.page .card .seg', props: ['display', 'height', ...box, 'background-color'] },
	{ name: 'sample', theirs: `${SV} .codeblock`, ours: '.page .codeblock', props: [...box, 'background-color', 'margin-top', 'direction'] },
	{ name: 'sample head', theirs: `${SV} .codeblock-head`, ours: '.page .codeblock-head', props: [...flex, ...box, ...paint, 'font-size', 'height'] },
	{ name: 'sample command', theirs: `${SV} .tok-c`, ours: '.page .tok-c', props: ['color', 'font-family', 'font-size'] },
	{ name: 'sample option', theirs: `${SV} .tok-f`, ours: '.page .tok-f', props: ['color'] },
	{ name: 'setting', theirs: `${SV} .srow`, ours: '.page .srow', props: [...flex, ...box, 'min-height', 'grid-template-columns'] },
	{ name: 'setting number', theirs: `${SV} .num`, ours: '.page .num', props: ['width', 'height', ...box, ...paint, ...text, 'text-align'] },
	{ name: 'key', theirs: `${SV} .srow-ctrl .mini-model`, ours: '.page .key', props: ['display', 'column-gap', 'align-items', ...box, 'font-size'] },
	{ name: 'key hint', theirs: `${SV} .srow-ctrl .mono-in`, ours: '.page .key .mono-in', props: ['font-family', 'font-size', 'color', 'direction'] },
	{ name: 'cancel key', theirs: `${SV} .srow-ctrl .btn-danger`, ours: '.page .key .btn-danger', props: ['height', ...box, ...paint, ...text] },
	{ name: 'side', theirs: `${SV} .side`, ours: '.page .side', props: ['display', 'row-gap', 'position', 'top'] },
	{ name: 'side title', theirs: `${SV} .side h3`, ours: '.page .side h3', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'loaded model', theirs: `${SV} .side .mini-model`, ours: '.page .side .mini-model', props: [...flex, 'padding-top', 'padding-bottom', 'grid-template-columns', 'height'] },
	{ name: 'loaded tile', theirs: `${SV} .side .hex-tile`, ours: '.page .side .hex-tile', props: ['width', 'height', 'font-size', 'color', 'background-image'] },
	{ name: 'loaded name', theirs: `${SV} .side .mname`, ours: '.page .side .mname', props: [...flex, 'font-size', 'font-weight'] },
	{ name: 'loaded bar', theirs: `${SV} .side .tier`, ours: '.page .side .tier', props: ['height', 'margin-top', 'background-color'] },
	{ name: 'helper', theirs: `${SV} .side .pill-helper`, ours: '.page .side .pill-helper', props: ['height', ...box, ...paint, 'font-size'] },
	{ name: 'unload all', theirs: `${SV} .side .btn-block`, ours: '.page .side .btn-block', props: ['height', 'width', 'margin-top', ...box, ...paint, ...text] },
	{ name: 'client', theirs: `${SV} .client`, ours: '.page .client', props: [...flex, 'padding-top', 'padding-bottom', 'font-size'] },
	{ name: 'client works', theirs: `${SV} .client .gen-dot`, ours: '.page .client .gen-dot', props: ['width', 'height'] },
	{ name: 'client waits', theirs: `${SV} .client .live-dot`, ours: '.page .client .live-dot', props: ['width', 'height', 'background-color'] },
	{ name: 'to requests', theirs: `${SV} .side .link-btn`, ours: '.page .side .link-btn', props: ['margin-top', ...paint, ...text] },
	{ name: 'exit text', theirs: `${SV} .side .card:last-child p`, ours: '.page .side .card:last-child p', props: ['font-size', 'line-height', 'color', 'margin-top', 'margin-bottom'] },
	{ name: 'exit', theirs: `${SV} .side .btn-danger`, ours: '.page .side .btn-danger', props: ['height', ...box, ...paint, ...text] }
];

const boardCases: FrameCase[] = [
	...head(AC),
	...tabs(AC),
	{ name: 'now', theirs: `${AC} .tabs-row .pill-live`, ours: '.page .tabs-row .pill-live', props: ['height', ...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'model choice', theirs: `${AC} .toolbar`, ours: '#activity-panel .toolbar', props: [...flex, 'margin-top', 'margin-bottom', 'height'] },
	{ name: 'numbers', theirs: `${AC} .metrics`, ours: '#activity-panel .metrics', props: ['display', 'column-gap', 'row-gap', 'margin-top', 'grid-template-columns'] },
	{ name: 'number', theirs: `${AC} .metric`, ours: '#activity-panel .metric', props: [...box, 'display', 'row-gap', 'background-color', 'height', 'width'] },
	{ name: 'number name', theirs: `${AC} .metric .k`, ours: '#activity-panel .metric .k', props: [...flex, 'font-size', 'color'] },
	{ name: 'number value', theirs: `${AC} .metric .v`, ours: '#activity-panel .metric .v', props: ['font-size', 'font-weight', 'line-height', 'color'] },
	{ name: 'number unit', theirs: `${AC} .metric small`, ours: '#activity-panel .metric small', props: ['font-size', 'font-weight', 'color'] },
	{ name: 'number text', theirs: `${AC} .metric .x`, ours: '#activity-panel .metric .x', props: ['font-size', 'color', 'line-height', 'min-height'] },
	{ name: 'small chart', theirs: `${AC} .metric .spark`, ours: '#activity-panel .metric .spark', props: ['height', 'width', 'display', 'margin-top'] },
	{ name: 'memory bar', theirs: `${AC} .metric .meter`, ours: '#activity-panel .metric .meter', props: ['height', 'margin-top', 'background-color', 'border-top-left-radius'] },
	{ name: 'memory used', theirs: `${AC} .metric .meter i`, ours: '#activity-panel .metric .meter i', props: ['background-color', 'height'] },
	{ name: 'charts', theirs: `${AC} .charts`, ours: '#activity-panel .charts', props: ['display', 'column-gap', 'align-items', 'margin-top', 'grid-template-columns'] },
	{ name: 'chart card', theirs: `${AC} .chart-card`, ours: '#activity-panel .chart-card', props: [...box, 'background-color', 'height', 'width'] },
	{ name: 'chart title', theirs: `${AC} .chart-card h3`, ours: '#activity-panel .chart-card h3', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	{ name: 'chart sub', theirs: `${AC} .chart-card .sub`, ours: '#activity-panel .chart-card .sub', props: ['font-size', 'color', 'margin-top', 'margin-bottom'] },
	{ name: 'chart', theirs: `${AC} .chart-wrap svg`, ours: '#activity-panel .chart-wrap svg', props: ['height', 'width'] },
	{ name: 'chart line', theirs: `${AC} .chart-wrap .line`, ours: '#activity-panel .chart-wrap .line', props: ['stroke', 'stroke-width', 'fill', 'stroke-linejoin'] },
	{ name: 'chart area', theirs: `${AC} .chart-wrap .area`, ours: '#activity-panel .chart-wrap .area', props: ['fill', 'opacity'] },
	{ name: 'chart grid', theirs: `${AC} .chart-wrap .grid-line`, ours: '#activity-panel .chart-wrap .grid-line', props: ['stroke', 'stroke-width'] },
	{ name: 'chart number', theirs: `${AC} .chart-wrap .tick`, ours: '#activity-panel .chart-wrap .tick', props: ['fill', 'font-size', 'font-family'] },
	{ name: 'chart end', theirs: `${AC} .chart-wrap .endlbl`, ours: '#activity-panel .chart-wrap .endlbl', props: ['fill', 'font-size', 'font-weight'] },
	{ name: 'experts card', theirs: `${AC} .card`, ours: '#activity-panel .card', props: [...box, 'background-color', 'margin-top'] },
	{ name: 'experts title', theirs: `${AC} .card h3`, ours: '#activity-panel .card h3', props: [...text, ...flex, 'margin-bottom'] },
	{ name: 'layer', theirs: `${AC} .card .badge-lvl`, ours: '#activity-panel .card .badge', props: [...box, ...paint, 'font-size', 'font-weight'] },
	{ name: 'experts', theirs: `${AC} .experts`, ours: '#activity-panel .experts', props: [...flex, 'grid-template-columns'] },
	{ name: 'hive', theirs: `${AC} .hive`, ours: '#activity-panel .hive', props: ['width', 'height', 'display'] },
	{ name: 'limit', theirs: `${AC} .why`, ours: '#activity-panel .why', props: [...box, 'margin-top', 'background-color', 'font-size', 'line-height'] },
	{ name: 'split', theirs: `${AC} .why .split`, ours: '#activity-panel .why .split', props: ['display', 'height', 'column-gap', 'margin-top', 'border-top-left-radius', 'overflow-x'] },
	{ name: 'split wait', theirs: `${AC} .why .split .t-wait`, ours: '#activity-panel .why .split .t-wait', props: [...paint, 'font-size', 'font-weight', 'display', 'padding-inline-start'] },
	{ name: 'split compute', theirs: `${AC} .why .split .t-comp`, ours: '#activity-panel .why .split .t-comp', props: paint },
	{ name: 'legend', theirs: `${AC} .why .legend-row`, ours: '#activity-panel .why .legend-row', props: ['display', 'column-gap', 'margin-top', 'font-size'] },
	{ name: 'to the model', theirs: `${AC} .experts .link-btn`, ours: '#activity-panel .experts .link-btn', props: ['margin-top', ...paint, ...text] },
	{ name: 'counters title', theirs: `${AC} .section-title`, ours: '#activity-panel .section-title', props: [...text, 'margin-top', 'margin-bottom', 'color'] },
	...table(`${AC} [data-tabpanel="engine"]`, '#activity-panel'),
	{ name: 'counters group', theirs: `${AC} .tbl .grp th`, ours: '#activity-panel .tbl .grp th', props: [...box, ...paint, ...text] },
	{ name: 'counter name', theirs: `${AC} .tbl .mono`, ours: '#activity-panel .tbl .mono', props: ['font-family', 'font-size', 'direction'] },
	{ name: 'counter value', theirs: `${AC} .tbl td.n`, ours: '#activity-panel .tbl td.n', props: ['text-align', 'font-variant-numeric'] }
];
const RQ = `${AC} [data-tabpanel="requests"]`;
const requestCases: FrameCase[] = [
	{ name: 'toolbar', theirs: `${RQ} .toolbar`, ours: '#activity-panel .toolbar', props: [...flex, 'margin-top', 'margin-bottom'] },
	{ name: 'search', theirs: `${RQ} .search .field`, ours: '#activity-panel .find .field', props: ['height', 'width', ...box, ...paint, 'font-size'] },
	{ name: 'chosen filter', theirs: `${RQ} .filter[aria-pressed="true"]`, ours: '#activity-panel .filter[aria-pressed="true"]', props: ['height', ...box, ...paint, ...text] },
	{ name: 'filter', theirs: `${RQ} .filter[aria-pressed="false"]`, ours: '#activity-panel .filter[aria-pressed="false"]', props: ['height', ...box, ...paint, ...text] },
	...table(RQ, '#activity-panel'),
	{ name: 'open row', theirs: `${RQ} .row-btn`, ours: '#activity-panel .row-btn', props: [...flex, ...paint, ...text, 'padding-top', 'padding-inline-start'] },
	{ name: 'running', theirs: `${RQ} .pill-info`, ours: '#activity-panel .pill-info', props: ['height', ...box, ...paint, 'font-size', 'font-weight', 'column-gap'] },
	{ name: 'done', theirs: `${RQ} .pill-live`, ours: '#activity-panel .pill-live', props: ['height', ...box, ...paint] },
	{ name: 'error', theirs: `${RQ} .pill-miss`, ours: '#activity-panel .pill-miss', props: ['height', ...box, ...paint] },
	{ name: 'stopped', theirs: `${RQ} .pill-warn`, ours: '#activity-panel .pill-warn', props: ['height', ...box, ...paint] },
	{ name: 'details', theirs: `${RQ} .detail td`, ours: '#activity-panel .detail td', props: [...box, 'background-color', 'white-space-collapse'] },
	{ name: 'time line title', theirs: `${RQ} .detail td > div`, ours: '#activity-panel .detail td .line-title', props: ['font-weight', 'margin-bottom'] },
	{ name: 'time line', theirs: `${RQ} .detail .split`, ours: '#activity-panel .detail .split', props: ['display', 'height', 'column-gap', 'margin-top', 'width', 'border-top-left-radius'] },
	{ name: 'time line writing', theirs: `${RQ} .detail .t-wait`, ours: '#activity-panel .detail .t-wait', props: [...paint, 'font-size', 'font-weight'] },
	{ name: 'time line facts', theirs: `${RQ} .detail .legend-row.muted`, ours: '#activity-panel .detail .legend-row.muted', props: ['display', 'column-gap', 'font-size', 'color', 'margin-top'] }
];
const LG = `${AC} [data-tabpanel="logs"]`;
const logCases: FrameCase[] = [
	{ name: 'log session', theirs: `${LG} select.field`, ours: '#activity-panel .toolbar .pick .field', props: ['height', 'min-width', 'font-size', 'border-top-left-radius', 'border-top-color', ...paint] },
	{ name: 'log filter', theirs: `${LG} .seg.sm`, ours: '#activity-panel .seg.sm', props: ['display', 'height', ...box, 'background-color'] },
	{ name: 'log search', theirs: `${LG} .search .field`, ours: '#activity-panel .find .field', props: ['height', 'width', 'font-size', 'border-top-left-radius'] },
	{ name: 'log actions', theirs: `${LG} .toolbar .end`, ours: '#activity-panel .toolbar .end', props: flex },
	{ name: 'log', theirs: `${LG} .logview`, ours: '#activity-panel .logview', props: [...box, ...paint, 'font-family', 'font-size', 'line-height', 'direction', 'overflow-y'] },
	{ name: 'log line', theirs: `${LG} .ll`, ours: '#activity-panel .ll', props: ['display', 'column-gap', 'padding-top', 'padding-left', 'padding-right'] },
	{ name: 'log time', theirs: `${LG} .ll .lt`, ours: '#activity-panel .ll .lt', props: ['color'] },
	{ name: 'log warning', theirs: `${LG} .ll.warn .lv`, ours: '#activity-panel .ll.warn .lv', props: ['color', 'font-weight'] },
	{ name: 'log error', theirs: `${LG} .ll.err`, ours: '#activity-panel .ll.err', props: ['background-color'] },
	{ name: 'log error word', theirs: `${LG} .ll.err .lv`, ours: '#activity-panel .ll.err .lv', props: ['color', 'font-weight'] }
];

async function compare(prototype: Page, page: Page, cases: FrameCase[]): Promise<string[]> {
	await page.mouse.move(0, 0);
	await prototype.mouse.move(0, 0);
	const theirs = await Promise.all(cases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
	const ours = await Promise.all(cases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
	return compareFrame(cases, theirs, ours);
}

async function show(prototype: Page, area: string): Promise<void> {
	await prototype.locator(`.nav-item[data-go="${area}"]`).click();
	await expect(prototype.locator(`#screen-${area}`)).toBeVisible();
}

const keys = [{ id: 'k1', name: 'Claude Code', hint: 'sk-spark-...a41f', created_ms: Date.now() - 1000, last_used_ms: Date.now() - 125_000 }];

for (const theme of ['light', 'dark'] as const) {
	test(`the Agents screen and its window match the prototype, ${theme} theme`, async ({ page, context }) => {
		await open(page, 'agents', { theme, level: 'developer', manager: { connections } });
		await page.addStyleTag({ content: still });
		await expect(page.locator('.acard')).toHaveCount(8);
		const prototype = await openPrototype(context, theme);
		await show(prototype, 'agents');
		const problems = await compare(prototype, page, agentCases);

		await page.locator('[data-agent="claude-code"] .btn-primary').click();
		await prototype.locator(`${AG} button[data-agent="Claude Code"]`).first().click();
		await expect(prototype.locator(`${SH} .window`)).toBeVisible();
		await expect(page.locator('.window [data-step="model"] .tier')).toBeVisible();
		problems.push(...(await compare(prototype, page, [...windowCases, ...modelStep])));
		await prototype.locator('#agExpOk').check();
		await prototype.locator('#agNext').click();
		await page.locator('.window-foot .btn-primary').click();
		await expect(page.locator('.window [data-step="folder"]')).toBeVisible();
		problems.push(...(await compare(prototype, page, folderStep)));
		await prototype.locator('#agNext').click();
		await page.locator('.window-foot .btn-primary').click();
		await page.locator('.window .inline-actions .btn').click();
		await expect(page.locator('.window .callout.ok')).toBeVisible();
		await prototype.locator('#agTest').click();
		await expect(prototype.locator('#agResult')).toBeVisible();
		problems.push(...(await compare(prototype, page, endStep)));
		await page.keyboard.press('Escape');
		await prototype.locator(`${SH} .window-foot [data-close]`).click();

		await page.locator('#agents-tab-saved').click();
		await prototype.locator(`${AG} [data-tab="saved"]`).click();
		await expect(page.locator('[data-connection]').first()).toBeVisible();
		problems.push(...(await compare(prototype, page, savedCases)));
		expect(problems).toEqual([]);
	});

	test(`the Server screen matches the prototype, ${theme} theme`, async ({ page, context }) => {
		await open(page, 'server', { theme, level: 'developer', manager: { access: { keys } } });
		await page.addStyleTag({ content: still });
		await expect(page.locator('.key')).toBeVisible();
		const prototype = await openPrototype(context, theme);
		await show(prototype, 'server');
		expect(await compare(prototype, page, serverCases)).toEqual([]);
	});

	test(`the Activity screen matches the prototype, ${theme} theme`, async ({ page, context }) => {
		await open(page, 'activity', { theme, level: 'developer' });
		await page.addStyleTag({ content: still });
		await expect(page.locator('[data-table="counters"]')).toBeVisible();
		const prototype = await openPrototype(context, theme);
		await show(prototype, 'activity');
		const problems = await compare(prototype, page, boardCases);
		for (const [tab, cases] of [['requests', requestCases], ['logs', logCases]] as const) {
			await page.locator(`#activity-tab-${tab}`).click();
			await prototype.locator(`${AC} [data-tab="${tab}"]`).click();
			if (tab === 'requests') await page.locator('tr[data-request="9"] .row-btn').click();
			// the prototype has only the full text of the log
			else await page.getByRole('button', { name: 'הטקסט המלא' }).click();
			await expect(page.locator(tab === 'requests' ? '#request-9' : '.ll.err')).toBeVisible();
			problems.push(...(await compare(prototype, page, cases)));
		}
		expect(problems).toEqual([]);
	});
}
