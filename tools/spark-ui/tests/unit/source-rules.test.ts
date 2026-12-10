// Rules for the source files themselves: right-to-left safe CSS, and no text outside the translation files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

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
