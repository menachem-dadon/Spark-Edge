// Compares the computed style of each component with the approved prototype (docs/ui-prototype/index.html).
// The prototype markup is added to the prototype page, so its own CSS styles it. The same values must come out in the gallery.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { frame, openApp, openGallery } from './helpers';

type Theme = 'light' | 'dark';

const box = ['height', 'padding-top', 'padding-bottom', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color', 'border-inline-start-width'];
const paint = ['background-color', 'background-image', 'color', 'box-shadow'];
const type = ['font-family', 'font-size', 'font-weight'];

interface Case {
	name: string;
	// Prototype markup and the element in it to measure.
	html: string;
	pick: string;
	// The gallery section and the element in its Hebrew frame to measure.
	section: string;
	find: string;
	props: string[];
	// Opens an overlay in the gallery first, if the element is in one.
	open?: (area: Locator, page: Page) => Promise<void>;
}

const openMenu = async (area: Locator, page: Page) => {
	await area.getByRole('button', { name: 'פעולות על השיחה' }).click();
	await expect(page.getByRole('menu')).toBeVisible();
};
const openPicker = async (area: Locator, page: Page) => {
	await area.getByRole('button', { name: /^(בסיסי|מתקדם|מפתח)$/ }).click();
	await expect(page.locator('.menu')).toBeVisible();
};
const openSheet = async (area: Locator, page: Page) => {
	await area.getByRole('button', { name: 'פתיחת חלון צד' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
};
const showToast = async (area: Locator, _page: Page) => {
	await area.getByRole('button', { name: 'הודעה עם ביטול' }).click();
	await expect(area.locator('.toast')).toBeVisible();
};

const cases: Case[] = [
	{ name: 'button', html: '<button class="btn">x</button>', pick: '.btn', section: 'buttons', find: '.btn:not(.btn-primary):not(.btn-ghost):not(.btn-danger):not(.btn-sm)', props: [...box, ...paint, ...type, 'gap'] },
	{ name: 'primary button', html: '<button class="btn btn-primary">x</button>', pick: '.btn', section: 'buttons', find: '.btn-primary:not(.btn-sm)', props: [...box, ...paint, ...type] },
	{ name: 'quiet button', html: '<button class="btn btn-ghost">x</button>', pick: '.btn', section: 'buttons', find: '.btn-ghost:not(.btn-sm)', props: [...box, ...paint, ...type] },
	{ name: 'danger button', html: '<button class="btn btn-danger">x</button>', pick: '.btn', section: 'buttons', find: '.btn-danger', props: [...box, ...paint, ...type] },
	{ name: 'small button', html: '<button class="btn btn-sm">x</button>', pick: '.btn', section: 'buttons', find: '.btn-sm:not(.btn-primary):not(.btn-ghost):not(.btn-danger)', props: [...box, ...paint, ...type, 'gap'] },
	{ name: 'icon button', html: '<button class="icon-btn">x</button>', pick: '.icon-btn', section: 'buttons', find: '.icon-btn:not(.sm)', props: ['width', 'height', 'border-top-left-radius', 'color', 'background-color'] },
	{ name: 'small icon button', html: '<button class="icon-btn sm">x</button>', pick: '.icon-btn', section: 'buttons', find: '.icon-btn.sm', props: ['width', 'height', 'border-top-left-radius'] },
	{ name: 'link button', html: '<button class="link-btn">x</button>', pick: '.link-btn', section: 'buttons', find: '.link-btn', props: ['color', 'gap', ...type] },
	{ name: 'text field', html: '<input class="field">', pick: '.field', section: 'fields', find: '.fld input.field:not(.mono):not(.num)', props: [...box, ...paint, ...type] },
	{ name: 'field label', html: '<div class="fld"><label class="lbl">x</label><div class="hint">y</div></div>', pick: '.lbl', section: 'fields', find: '.fld > .lbl', props: [...type, 'color'] },
	{ name: 'field hint', html: '<div class="fld"><label class="lbl">x</label><div class="hint">y</div></div>', pick: '.hint', section: 'fields', find: '.fld .hint', props: [...type, 'color', 'line-height'] },
	{ name: 'field stack', html: '<div class="fld"><label class="lbl">x</label></div>', pick: '.fld', section: 'fields', find: '.fld', props: ['display', 'row-gap'] },
	{ name: 'search field', html: '<label class="search"><svg class="i"></svg><input class="field"></label>', pick: '.field', section: 'fields', find: '.search .field', props: ['padding-inline-start', 'padding-inline-end', 'height'] },
	{ name: 'search icon', html: '<label class="search"><svg class="i"></svg><input class="field"></label>', pick: 'svg', section: 'fields', find: '.search > svg', props: ['position', 'inset-inline-start', 'width', 'height', 'color'] },
	{ name: 'code field', html: '<input class="field mono">', pick: '.field', section: 'fields', find: 'input.field.mono', props: [...box, ...type, 'direction', 'text-align'] },
	{ name: 'text area', html: '<textarea class="field"></textarea>', pick: '.field', section: 'fields', find: 'textarea.field', props: ['min-height', 'padding-top', 'padding-inline-start', 'line-height', 'border-top-left-radius', 'border-top-color', 'background-color'] },
	{ name: 'select box', html: '<select class="field"><option>x</option></select>', pick: '.field', section: 'fields', find: 'select.field', props: [...box, 'background-color', 'color', ...type] },
	{ name: 'switch off', html: '<label class="switch"><input type="checkbox"><span class="track"><span class="thumb"></span></span></label>', pick: '.track', section: 'switch', find: '.switch input:not(:checked) + .track', props: ['width', 'height', 'border-top-left-radius', 'border-top-color', 'background-color'] },
	{ name: 'switch off knob', html: '<label class="switch"><input type="checkbox"><span class="track"><span class="thumb"></span></span></label>', pick: '.thumb', section: 'switch', find: '.switch input:not(:checked) + .track .thumb', props: ['width', 'height', 'top', 'background-color', 'transform'] },
	{ name: 'switch on', html: '<label class="switch"><input type="checkbox" checked><span class="track"><span class="thumb"></span></span></label>', pick: '.track', section: 'switch', find: '.switch input:checked + .track', props: ['border-top-color', 'background-color'] },
	{ name: 'switch on knob', html: '<label class="switch"><input type="checkbox" checked><span class="track"><span class="thumb"></span></span></label>', pick: '.thumb', section: 'switch', find: '.switch input:checked + .track .thumb', props: ['background-color', 'transform'] },
	{ name: 'segmented', html: '<div class="seg"><button aria-pressed="true">x</button><button aria-pressed="false">y</button></div>', pick: '.seg', section: 'segmented', find: '.seg:not(.sm)', props: [...box, 'background-color', 'gap'] },
	{ name: 'segmented chosen', html: '<div class="seg"><button aria-pressed="true">x</button></div>', pick: 'button', section: 'segmented', find: '.seg:not(.sm) button[aria-pressed="true"]', props: [...box, ...paint, ...type] },
	{ name: 'segmented other', html: '<div class="seg"><button aria-pressed="false">x</button></div>', pick: 'button', section: 'segmented', find: '.seg:not(.sm) button[aria-pressed="false"]', props: [...box, 'color', 'background-color', ...type] },
	{ name: 'slider', html: '<input type="range" class="range">', pick: '.range', section: 'fields', find: 'input.range', props: ['height', 'background-color', 'cursor'] },
	{ name: 'settings group', html: '<div class="sgroup"><div class="srow"></div></div>', pick: '.sgroup', section: 'rows', find: '.sgroup', props: ['border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color'] },
	{ name: 'group title', html: '<h3 class="sgroup-title">x</h3>', pick: '.sgroup-title', section: 'rows', find: 'section + section .sgroup-title', props: [...type, 'gap', 'margin-top', 'margin-bottom', 'margin-inline-start'] },
	{ name: 'settings row', html: '<div class="sgroup"><div class="srow"><span class="srow-icon"></span><div></div><div class="srow-ctrl"></div></div></div>', pick: '.srow', section: 'rows', find: '.srow:not(.stack-row)', props: ['display', 'align-items', 'padding-top', 'padding-inline-start', 'padding-inline-end', 'min-height', 'gap', 'grid-template-columns'] },
	{ name: 'row divider', html: '<div class="sgroup"><div class="srow"></div><div class="srow"></div></div>', pick: '.srow + .srow', section: 'rows', find: '.srow + .srow', props: ['border-top-width', 'border-top-color'] },
	{ name: 'row icon', html: '<span class="srow-icon"></span>', pick: '.srow-icon', section: 'rows', find: '.srow-icon', props: ['width', 'height', 'border-top-left-radius', 'border-top-color', 'background-color', 'color'] },
	{ name: 'row title', html: '<div class="srow-title">x</div>', pick: '.srow-title', section: 'rows', find: '.srow-title', props: [...type, 'color', 'gap'] },
	{ name: 'row description', html: '<div class="srow-desc">x</div>', pick: '.srow-desc', section: 'rows', find: '.srow-desc', props: [...type, 'color', 'line-height', 'margin-top'] },
	{ name: 'level badge', html: '<span class="badge-lvl">x</span>', pick: '.badge-lvl', section: 'levels', find: '.badge-lvl', props: ['padding-top', 'padding-inline-start', 'border-top-left-radius', 'background-color', 'color', 'font-size', 'font-weight'] },
	{ name: 'app tile', html: '<span class="app-tile on">C</span>', pick: '.app-tile', section: 'sheet', find: '.app-tile.on', open: openSheet, props: ['width', 'height', 'border-top-left-radius', 'background-image', 'color', 'font-size', 'font-weight'] },
	{ name: 'action menu', html: '<div class="ctx" role="menu"><button role="menuitem">x</button></div>', pick: '.ctx', section: 'menus', find: '.ctx', open: openMenu, props: ['width', 'padding-top', 'padding-inline-start', 'border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color', 'box-shadow'] },
	{ name: 'menu item', html: '<div class="ctx" role="menu"><button role="menuitem">x</button></div>', pick: '[role="menuitem"]', section: 'menus', find: '.ctx [role="menuitem"]', open: openMenu, props: ['height', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'gap', 'color', 'font-size'] },
	{ name: 'picker', html: '<div class="menu-anchor"><div class="menu"><div class="menu-sep"></div></div></div>', pick: '.menu', section: 'menus', find: '.menu', open: openPicker, props: ['width', 'padding-top', 'padding-inline-start', 'border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color', 'box-shadow'] },
	{ name: 'picker option', html: '<div class="menu"><button class="menu-item" aria-pressed="false"><span></span><span class="nm">x</span><span></span></button></div>', pick: '.menu-item', section: 'menus', find: '.menu-item[aria-pressed="false"]', open: openPicker, props: ['padding-top', 'padding-inline-start', 'border-top-left-radius', 'gap', 'background-color', 'grid-template-columns'] },
	{ name: 'picker chosen option', html: '<div class="menu"><button class="menu-item" aria-pressed="true">x</button></div>', pick: '.menu-item', section: 'menus', find: '.menu-item[aria-pressed="true"]', open: openPicker, props: ['background-color'] },
	{ name: 'picker option name', html: '<div class="menu-item"><span class="nm">x</span></div>', pick: '.nm', section: 'menus', find: '.menu-item .nm', open: openPicker, props: ['font-size', 'font-weight'] },
	{ name: 'picker divider', html: '<div class="menu"><div class="menu-sep"></div></div>', pick: '.menu-sep', section: 'menus', find: '.menu .menu-sep', open: openPicker, props: ['height', 'background-color', 'margin-top', 'margin-inline-start'] },
	{ name: 'side sheet backdrop', html: '<div class="sheet-overlay"></div>', pick: '.sheet-overlay', section: 'sheet', find: '.sheet-overlay', open: openSheet, props: ['background-color', 'z-index'] },
	{ name: 'side sheet', html: '<div class="sheet"></div>', pick: '.sheet', section: 'sheet', find: '.sheet', open: openSheet, props: ['width', 'background-color', 'box-shadow'] },
	{ name: 'side sheet head', html: '<div class="sheet-head"><h2>x</h2></div>', pick: '.sheet-head', section: 'sheet', find: '.sheet-head', open: openSheet, props: ['padding-top', 'padding-inline-start', 'padding-inline-end', 'gap', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'side sheet title', html: '<div class="sheet-head"><h2>x</h2></div>', pick: 'h2', section: 'sheet', find: '.sheet-head h2', open: openSheet, props: ['font-family', 'font-size', 'font-weight', 'line-height', 'margin-top'] },
	{ name: 'side sheet body', html: '<div class="sheet-body"></div>', pick: '.sheet-body', section: 'sheet', find: '.sheet-body', open: openSheet, props: ['padding-top', 'padding-inline-start', 'gap'] },
	{ name: 'side sheet foot', html: '<div class="sheet-foot"></div>', pick: '.sheet-foot', section: 'sheet', find: '.sheet-foot', open: openSheet, props: ['padding-top', 'padding-inline-start', 'gap', 'border-top-width', 'border-top-color'] },
	{ name: 'toast', html: '<div class="toast"><span>x</span></div>', pick: '.toast', section: 'toast', find: '.toast', open: showToast, props: ['padding-top', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-color', 'background-color', 'box-shadow', 'gap', 'z-index'] }
];

function read(el: Element, names: string[]): Record<string, string> {
	const style = getComputedStyle(el);
	return Object.fromEntries([...names, 'direction'].map((name) => [name, style.getPropertyValue(name).trim()]));
}

// Values that look the same but are written differently.
function normalize(name: string, value: string | undefined, direction: string | undefined): string {
	if (name === 'text-align' && (value === 'start' || value === 'end')) return (value === 'start') === (direction === 'ltr') ? 'left' : 'right';
	// Column widths depend on the content. The count and the fixed first column must match.
	if (name === 'grid-template-columns') {
		const tracks = (value ?? '').split(/\s+/);
		return `${tracks.length} columns, first ${tracks[0]}`;
	}
	return value ?? '';
}

async function prototypeStyle(page: Page, item: Case): Promise<Record<string, string>> {
	return page.evaluate(
		({ html, pick, props }) => {
			const host = document.createElement('div');
			host.style.cssText = 'position: absolute; inset-block-start: 0; inset-inline-start: 0; z-index: 9999; width: 900px;';
			host.innerHTML = html;
			document.body.append(host);
			const el = host.querySelector(pick) ?? host.firstElementChild;
			if (!el) throw new Error(`No element for ${pick}.`);
			const style = getComputedStyle(el);
			const values = Object.fromEntries([...props, 'direction'].map((name) => [name, style.getPropertyValue(name).trim()]));
			host.remove();
			return values;
		},
		{ html: item.html, pick: item.pick, props: item.props }
	);
}

for (const theme of ['light', 'dark'] as Theme[]) {
	test(`every component matches the prototype, ${theme} theme`, async ({ page, context }) => {
		test.setTimeout(180_000);
		const prototype = await context.newPage();
		await prototype.goto('/prototype/');
		await prototype.evaluate((value) => {
			document.documentElement.dataset.theme = value;
			// Stop the prototype animations, so values are final.
			const style = document.createElement('style');
			style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
			document.head.append(style);
		}, theme);

		await openGallery(page, { theme: 'light', level: 'developer' });
		await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });

		const problems: string[] = [];
		// Measure the plain components first, then each overlay once: open it, measure everything in it, close it.
		const groups = new Map<Case['open'], Case[]>();
		for (const item of cases) groups.set(item.open, [...(groups.get(item.open) ?? []), item]);
		for (const [open, items] of groups) {
			const area = frame(page, items[0]?.section ?? '', `${theme}-he`);
			if (open) {
				await area.scrollIntoViewIfNeeded();
				await open(area, page);
			}
			for (const item of items) {
				// An overlay is in the frame's own layer, so look in the whole frame.
				const target = open ? page.locator(`[data-frame="${theme}-he"] ${item.find}`).first() : frame(page, item.section, `${theme}-he`).locator(item.find).first();
				await expect(target, `${item.name} is in the gallery`).toBeAttached();
				const ours = await target.evaluate(read, item.props);
				const theirs = await prototypeStyle(prototype, item);
				for (const name of item.props) {
					const a = normalize(name, theirs[name], theirs.direction);
					const b = normalize(name, ours[name], ours.direction);
					if (a !== b) problems.push(`${item.name} ${name}: prototype "${a}", gallery "${b}"`);
				}
			}
			if (open && open !== showToast) {
				await page.keyboard.press('Escape');
				await expect(page.locator('.sheet-overlay, .ctx, .menu')).toHaveCount(0);
			}
		}
		expect(problems).toEqual([]);
	});
}

// States the pointer or the keyboard brings: hover and focus.
interface StateCase {
	name: string;
	html: string;
	pick: string;
	section: string;
	find: string;
	how: 'hover' | 'focus';
	props: string[];
}

const states: StateCase[] = [
	{ name: 'button hover', html: '<button class="btn">x</button>', pick: '.btn', section: 'buttons', find: '.btn:not(.btn-primary):not(.btn-ghost):not(.btn-danger):not(.btn-sm):not(:disabled)', how: 'hover', props: ['background-color', 'color'] },
	{ name: 'primary button hover', html: '<button class="btn btn-primary">x</button>', pick: '.btn', section: 'buttons', find: '.btn-primary:not(.btn-sm)', how: 'hover', props: ['background-color'] },
	{ name: 'quiet button hover', html: '<button class="btn btn-ghost">x</button>', pick: '.btn', section: 'buttons', find: '.btn-ghost:not(.btn-sm)', how: 'hover', props: ['background-color'] },
	{ name: 'danger button hover', html: '<button class="btn btn-danger">x</button>', pick: '.btn', section: 'buttons', find: '.btn-danger', how: 'hover', props: ['background-color', 'color'] },
	{ name: 'icon button hover', html: '<button class="icon-btn">x</button>', pick: '.icon-btn', section: 'buttons', find: '.icon-btn:not(.sm)', how: 'hover', props: ['background-color', 'color'] },
	{ name: 'link button hover', html: '<button class="link-btn">x</button>', pick: '.link-btn', section: 'buttons', find: '.link-btn', how: 'hover', props: ['text-decoration-line', 'color'] },
	{ name: 'segmented hover', html: '<div class="seg"><button aria-pressed="false">x</button></div>', pick: 'button', section: 'segmented', find: '.seg:not(.sm) button[aria-pressed="false"]', how: 'hover', props: ['color', 'background-color'] },
	{ name: 'text field focus', html: '<input class="field">', pick: '.field', section: 'fields', find: '.fld input.field:not(.mono):not(.num)', how: 'focus', props: ['border-top-color', 'box-shadow', 'outline-style'] }
];

for (const theme of ['light', 'dark'] as Theme[]) {
	test(`hover and focus match the prototype, ${theme} theme`, async ({ page, context }) => {
		const prototype = await context.newPage();
		await prototype.goto('/prototype/');
		await prototype.evaluate((value) => {
			document.documentElement.dataset.theme = value;
			const style = document.createElement('style');
			style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; } #parity-host { position: fixed; inset-block-start: 0; inset-inline-start: 0; z-index: 2147483647; padding: 20px; }';
			document.head.append(style);
			// Close the welcome dialog of the prototype, so nothing covers the measured element.
			document.querySelectorAll<HTMLElement>('[role="dialog"], .onboard').forEach((el) => (el.hidden = true));
		}, theme);
		await openGallery(page, { theme: 'light' });
		await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });

		const problems: string[] = [];
		for (const item of states) {
			await prototype.evaluate((html) => {
				document.getElementById('parity-host')?.remove();
				const host = document.createElement('div');
				host.id = 'parity-host';
				host.innerHTML = html;
				document.body.append(host);
			}, item.html);
			const theirsEl = prototype.locator(`#parity-host ${item.pick}`).first();
			const oursEl = frame(page, item.section, `${theme}-he`).locator(item.find).first();
			await oursEl.scrollIntoViewIfNeeded();
			if (item.how === 'hover') {
				await theirsEl.hover();
				await oursEl.hover();
			} else {
				await theirsEl.focus();
				await oursEl.focus();
			}
			const theirs = await theirsEl.evaluate(read, item.props);
			const ours = await oursEl.evaluate(read, item.props);
			for (const name of item.props) {
				if (ours[name] !== theirs[name]) problems.push(`${item.name} ${name}: prototype "${theirs[name]}", gallery "${ours[name]}"`);
			}
			await page.mouse.move(0, 0);
			await prototype.mouse.move(0, 0);
		}
		expect(problems).toEqual([]);
	});
}

// The app frame: the same elements in the prototype page and in the app, measured where they live.
interface FrameCase {
	name: string;
	// The element in the prototype page, and the same element in the app.
	theirs: string;
	ours: string;
	props: string[];
	pseudo?: '::before';
}

const frameCases: FrameCase[] = [
	{ name: 'app grid', theirs: '#app', ours: '.app', props: ['display', 'grid-template-columns', 'grid-template-rows', 'min-width'] },
	{ name: 'title bar', theirs: '.titlebar', ours: '.titlebar', props: ['height', 'display', 'align-items'] },
	{ name: 'search button', theirs: '#cmdOpen', ours: '.cmd-trigger', props: ['width', 'height', 'padding-inline-start', 'padding-inline-end', 'border-top-left-radius', 'border-top-width', 'border-top-color', 'background-color', 'color', 'font-size', 'gap'] },
	{ name: 'rail', theirs: '.rail', ours: '.rail', props: ['width', 'display', 'flex-direction', 'align-items', 'row-gap', 'padding-top', 'padding-bottom'] },
	{ name: 'rail item', theirs: '.nav-item:not([aria-current])', ours: '.nav-item:not([aria-current])', props: ['width', 'height', 'border-top-left-radius', 'color', 'background-color', 'font-size', 'font-weight', 'row-gap', 'text-decoration-line'] },
	{ name: 'current rail item', theirs: '.nav-item[aria-current="page"]', ours: '.nav-item[aria-current="page"]', props: ['color', 'background-color', 'font-weight'] },
	{ name: 'current rail item icon', theirs: '.nav-item[aria-current="page"] svg', ours: '.nav-item[aria-current="page"] svg', props: ['width', 'height', 'color'] },
	{ name: 'current rail item mark', theirs: '.nav-item[aria-current="page"]', ours: '.nav-item[aria-current="page"]', pseudo: '::before', props: ['position', 'width', 'height', 'inset-inline-start', 'top', 'translate', 'border-top-left-radius', 'background-color'] },
	{ name: 'content pane', theirs: '#content', ours: '.content', props: ['background-color', 'border-start-start-radius', 'border-top-width', 'border-top-color', 'border-inline-start-width', 'overflow-x'] },
	{ name: 'engine strip', theirs: '#strip', ours: '.engine-strip', props: ['height', 'display', 'align-items', 'padding-inline-start', 'padding-inline-end', 'font-size', 'color'] },
	{ name: 'engine strip item', theirs: '#strip .es-item + .es-item', ours: '.engine-strip .es-item + .es-item', props: ['height', 'padding-inline-start', 'padding-inline-end', 'column-gap', 'border-inline-start-width', 'border-inline-start-color', 'white-space'] },
	{ name: 'engine strip value', theirs: '#strip .es-item b', ours: '.engine-strip .es-item b', props: ['color', 'font-weight'] },
	{ name: 'engine strip link', theirs: '#strip .es-link', ours: '.engine-strip .es-link', props: ['height', 'padding-inline-start', 'border-top-left-radius', 'color', 'font-size', 'column-gap'] },
	{ name: 'live dot', theirs: '#stripDot', ours: '.engine-strip .live-dot', props: ['width', 'height', 'border-top-left-radius', 'background-color', 'box-shadow'] }
];

const paletteCases: FrameCase[] = [
	{ name: 'palette backdrop', theirs: '#palette', ours: '.overlay', props: ['background-color', 'padding-top', 'z-index', 'display', 'justify-content'] },
	{ name: 'palette', theirs: '.palette', ours: '.palette', props: ['width', 'border-top-left-radius', 'border-top-color', 'background-color', 'box-shadow'] },
	{ name: 'palette search', theirs: '.pal-input', ours: '.pal-input', props: ['padding-top', 'padding-inline-start', 'column-gap', 'border-bottom-width', 'border-bottom-color'] },
	{ name: 'palette search field', theirs: '.pal-input input', ours: '.pal-input input', props: ['font-size', 'background-color', 'border-top-width'] },
	{ name: 'palette list', theirs: '.pal-list', ours: '.pal-list', props: ['max-height', 'padding-top', 'padding-inline-start'] },
	{ name: 'palette group', theirs: '.pal-group', ours: '.pal-group', props: ['font-size', 'font-weight', 'color', 'padding-top', 'padding-bottom', 'padding-inline-start'] },
	{ name: 'palette row', theirs: '.pal-item[aria-selected="false"]', ours: '.pal-item[aria-selected="false"]', props: ['height', 'padding-inline-start', 'border-top-left-radius', 'font-size', 'column-gap', 'background-color', 'color'] },
	{ name: 'chosen palette row', theirs: '.pal-item[aria-selected="true"]', ours: '.pal-item[aria-selected="true"]', props: ['background-color'] },
	{ name: 'chosen palette row icon', theirs: '.pal-item[aria-selected="true"] svg', ours: '.pal-item[aria-selected="true"] svg', props: ['width', 'height', 'color'] },
	{ name: 'palette hint', theirs: '.pal-item .hint', ours: '.pal-item .hint', props: ['font-size', 'color'] },
	{ name: 'palette foot', theirs: '.pal-foot', ours: '.pal-foot', props: ['padding-top', 'padding-inline-start', 'column-gap', 'border-top-width', 'border-top-color', 'font-size', 'color'] }
];

async function readFrame(page: Page, selector: string, props: string[], pseudo?: string): Promise<Record<string, string>> {
	return page.locator(selector).first().evaluate((el, { props, pseudo }) => {
		const style = getComputedStyle(el, pseudo);
		return Object.fromEntries(props.map((name) => [name, style.getPropertyValue(name).trim()]));
	}, { props, pseudo });
}

function compareFrame(items: FrameCase[], theirs: Record<string, string>[], ours: Record<string, string>[]): string[] {
	return items.flatMap((item, i) =>
		item.props
			.filter((name) => normalize(name, theirs[i]?.[name], 'rtl') !== normalize(name, ours[i]?.[name], 'rtl'))
			.map((name) => `${item.name} ${name}: prototype "${theirs[i]?.[name]}", app "${ours[i]?.[name]}"`)
	);
}

for (const theme of ['light', 'dark'] as Theme[]) {
	test(`the app frame matches the prototype, ${theme} theme`, async ({ page, context }) => {
		const prototype = await context.newPage();
		await prototype.goto('/prototype/');
		await prototype.evaluate((value) => {
			document.documentElement.dataset.theme = value;
			const style = document.createElement('style');
			style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
			document.head.append(style);
			document.querySelectorAll<HTMLElement>('.onboard').forEach((el) => (el.hidden = true));
		}, theme);
		// The prototype shows the advanced level and a loaded model, so the app does too.
		await openApp(page, 'chat', {
			theme,
			level: 'advanced',
			live: {
				models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false },
				metrics: { models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, prompt_tokens_per_second: 0, drive_bytes_per_second: 182 * 1024 ** 2, engine: true, paging: null } }, memory: { total_bytes: 16 * 1024 ** 3, available_bytes: 4.8 * 1024 ** 3 } }
			}
		});
		await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
		await page.mouse.move(0, 0);
		await prototype.mouse.move(0, 0);

		const theirs = await Promise.all(frameCases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
		const ours = await Promise.all(frameCases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
		const problems = compareFrame(frameCases, theirs, ours);

		// The palette, open with its full list.
		await prototype.locator('#cmdOpen').click();
		await expect(prototype.locator('#palette')).toBeVisible();
		await page.keyboard.press('Control+k');
		await expect(page.locator('.palette')).toBeVisible();
		await page.mouse.move(0, 0);
		await prototype.mouse.move(0, 0);
		const theirsPalette = await Promise.all(paletteCases.map((item) => readFrame(prototype, item.theirs, item.props, item.pseudo)));
		const oursPalette = await Promise.all(paletteCases.map((item) => readFrame(page, item.ours, item.props, item.pseudo)));
		problems.push(...compareFrame(paletteCases, theirsPalette, oursPalette));
		expect(problems).toEqual([]);
	});

	test(`rail hover matches the prototype, ${theme} theme`, async ({ page, context }) => {
		const prototype = await context.newPage();
		await prototype.goto('/prototype/');
		await prototype.evaluate((value) => {
			document.documentElement.dataset.theme = value;
			const style = document.createElement('style');
			style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
			document.head.append(style);
			document.querySelectorAll<HTMLElement>('.onboard').forEach((el) => (el.hidden = true));
		}, theme);
		await openApp(page, 'chat', { theme });
		await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
		const problems: string[] = [];
		for (const [name, theirsSel, oursSel] of [
			['rail item hover', '.nav-item[data-go="models"]', '.nav-item[data-area="models"]'],
			['search button hover', '#cmdOpen', '.cmd-trigger']
		] as const) {
			await prototype.locator(theirsSel).hover();
			await page.locator(oursSel).hover();
			const props = ['background-color', 'color'];
			const theirs = await readFrame(prototype, theirsSel, props);
			const ours = await readFrame(page, oursSel, props);
			for (const prop of props) if (theirs[prop] !== ours[prop]) problems.push(`${name} ${prop}: prototype "${theirs[prop]}", app "${ours[prop]}"`);
		}
		expect(problems).toEqual([]);
	});
}
