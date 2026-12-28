// Rules for the source files themselves: right-to-left safe CSS, and no text outside the translation files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse, type AST } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { textSizes } from '$lib/design-system/tokens';

const root = join(__dirname, '..', '..', 'src');

function files(dir: string, ext: RegExp): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? files(path, ext) : ext.test(name) ? [path] : [];
	});
}

const svelteFiles = files(root, /\.svelte$/);
const styleSources = [...svelteFiles, ...files(root, /\.css$/)];

function styles(path: string): string {
	const source = readFileSync(path, 'utf8');
	if (path.endsWith('.css')) return source;
	return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
}

describe('CSS works in both directions', () => {
	// Physical sides break in right-to-left. Use inline-start/end and block-start/end instead.
	const physical = /(?:^|[;{\s])(?:margin|padding|border)-(?:left|right)\s*:|(?:^|[;{\s])(?:left|right)\s*:|text-align\s*:\s*(?:left|right)|float\s*:\s*(?:left|right)|(?:margin|padding|inset)\s*:\s*[^;{}]*\s[^;{}]*\s[^;{}]*\s[^;{}]*;/;

	it.each(styleSources.map((path) => [relative(root, path), path]))('%s uses logical sides only', (_name, path) => {
		const lines = styles(path)
			.split('\n')
			// A four-value shorthand is fine when its start and end values are equal, so the direction does not matter.
			.filter((line) => physical.test(line) && !symmetricShorthand(line));
		expect(lines).toEqual([]);
	});
});

function symmetricShorthand(line: string): boolean {
	const shorthand = /(?:margin|padding|inset)\s*:\s*([^;{}]+);/.exec(line);
	if (!shorthand?.[1] || /(?:^|[;{\s])(?:left|right)\s*:|(?:margin|padding|border)-(?:left|right)|text-align|float/.test(line)) return false;
	const values = shorthand[1].trim().split(/\s+/);
	return values.length !== 4 || values[1] === values[3];
}

describe('all user text comes from the translation files', () => {
	// Key caps keep their Windows names in every language.
	const allowed = new Set(['Spark Edge', 'Esc', 'Enter', 'Ctrl', 'Alt', 'Shift', 'Tab', 'Space']);

	function markup(source: string): string {
		return source
			.replace(/<script[\s\S]*?<\/script>/g, '')
			.replace(/<style[\s\S]*?<\/style>/g, '')
			.replace(/<!--[\s\S]*?-->/g, '');
	}

	it.each(svelteFiles.map((path) => [relative(root, path), path]))('%s has no fixed text', (_name, path) => {
		const html = markup(readFileSync(path, 'utf8'));
		const problems: string[] = [];
		// Text between tags, outside {expressions}.
		let plain = html;
		for (let before = ''; before !== plain; ) {
			before = plain;
			plain = plain.replace(/\{[^{}]*\}/g, ' ');
		}
		const textNodes = plain.match(/>([^<>]+)</g) ?? [];
		for (const node of textNodes) {
			const value = node.slice(1, -1).trim();
			if (/[A-Za-z\u0590-\u05FF]{2,}/.test(value) && !allowed.has(value)) problems.push(value);
		}
		// Attributes that screen readers or tooltips read.
		for (const match of html.matchAll(/\s(aria-label|title|placeholder|alt)="([^"{]*)"/g)) {
			if (/[A-Za-z\u0590-\u05FF]/.test(match[2] ?? '')) problems.push(`${match[1]}="${match[2]}"`);
		}
		expect(problems).toEqual([]);
	});

	it('keeps Hebrew letters inside the translation files only', () => {
		const sources = files(root, /\.(svelte|ts)$/).filter((path) => !relative(root, path).startsWith(join('lib', 'i18n')));
		const offenders = sources.filter((path) => /[\u0590-\u05FF]/.test(readFileSync(path, 'utf8'))).map((path) => relative(root, path));
		expect(offenders).toEqual([]);
	});
});

describe('every small part of the page is ours, not the one of Windows (wave UI-16)', () => {
	// Every HTML element of a component, also inside conditions and snippets.
	function elements(source: string): AST.RegularElement[] {
		const found: AST.RegularElement[] = [];
		const visit = (node: unknown): void => {
			if (Array.isArray(node)) return node.forEach(visit);
			if (!node || typeof node !== 'object') return;
			if ((node as { type?: string }).type === 'RegularElement') found.push(node as AST.RegularElement);
			Object.values(node).forEach(visit);
		};
		visit(parse(source, { modern: true }).fragment);
		return found;
	}
	const has = (element: AST.RegularElement, name: string) => element.attributes.some((attribute) => attribute.type === 'Attribute' && attribute.name === name);

	it.each(svelteFiles.map((path) => [relative(root, path).replaceAll('\\', '/'), path]))('%s', (name, path) => {
		const problems = elements(readFileSync(path, 'utf8')).flatMap((element) => {
			// The title of a frame is its name for a screen reader, and shows no tooltip.
			if (has(element, 'title') && element.name !== 'iframe') return [`<${element.name} title>: use tip()`];
			if (element.name === 'datalist') return ['<datalist>: use SuggestField'];
			if (element.name === 'select' && !name.endsWith('components/Select.svelte')) return ['<select>: use Select'];
			if (element.name === 'input' && !name.endsWith('components/Range.svelte') && !name.endsWith('components/LevelSlider.svelte') && element.attributes.some((attribute) => attribute.type === 'Attribute' && attribute.name === 'type' && JSON.stringify(attribute.value).includes('"range"'))) return ['<input type="range">: use Range'];
			return [];
		});
		expect(problems).toEqual([]);
	});
});

describe('every part takes its text size and its corner from the design values (wave UI-18)', () => {
	const sizes = new Set<number>(textSizes);

	// Every rule of a file: its selector and its declarations.
	function rules(path: string): { selector: string; body: string }[] {
		const css = styles(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '');
		return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }));
	}

	function problems(path: string): string[] {
		// The thinking slider keeps the look that was approved for it, and the page in the export window is a picture of paper.
		const own = (selector: string) => path.endsWith('LevelSlider.svelte') || selector.includes('.doc-page') || selector.startsWith('::-webkit');
		return rules(path).filter(({ selector }) => !own(selector)).flatMap(({ selector, body }) => {
			const found: string[] = [];
			const value = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim() ?? '';
			const size = /^([\d.]+)px$/.exec(value('font-size'))?.[1] ?? /([\d.]+)px/.exec(value('font'))?.[1];
			if (size && !sizes.has(Number(size))) found.push(`${selector}: text of ${size}px, use one of ${[...sizes].join(', ')}`);
			for (const [, corners] of body.matchAll(/radius\s*:\s*([^;]+)/g)) {
				// A corner up to 4px belongs to a tiny part, such as a color sample.
				for (const [, px] of corners!.matchAll(/([\d.]+)px/g)) if (Number(px) > 4 && Number(px) < 100 && !/var\(--r-/.test(corners!) && value('--corner') !== 'round') found.push(`${selector}: a corner of ${px}px, use --r-s, --r-m or --r-l`);
				if (/50%|999px/.test(corners!) && value('--corner') !== 'round') found.push(`${selector}: a round part needs "--corner: round" beside its radius`);
				if (corners!.trim() === 'inherit' && value('--corner') !== 'inherit') found.push(`${selector}: a corner of its parent needs "--corner: inherit" too`);
			}
			return found;
		});
	}

	it.each(styleSources.map((path) => [relative(root, path).replaceAll('\\', '/'), path]))('%s', (_name, path) => {
		expect(problems(path)).toEqual([]);
	});
});
