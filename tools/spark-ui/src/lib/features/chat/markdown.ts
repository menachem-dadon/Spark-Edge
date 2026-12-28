// Turns the Markdown of a message into safe HTML: tables and lists (GFM), code with colors, and math
// (KaTeX, loaded only when a message has math). Every result goes through DOMPurify, so a message cannot run code.
import DOMPurify from 'dompurify';
import cmake from 'highlight.js/lib/languages/cmake';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import nginx from 'highlight.js/lib/languages/nginx';
import powershell from 'highlight.js/lib/languages/powershell';
import { common } from 'lowlight';
import rehypeHighlight from 'rehype-highlight';
import rehypeStringify from 'rehype-stringify';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified, type PluggableList } from 'unified';
import { EXIT, visit } from 'unist-util-visit';
import type { Element, Root, Text } from 'hast';
import type { Root as MarkdownRoot } from 'mdast';
import { icons } from '$lib/design-system/icons';
import { needsMathNormalization, normalizeMath } from './math-text';

export interface MarkdownLabels {
	copy: string;
	preview: string;
	code: string;
	enlarge: string;
	diagram: string;
	diagramWait: string;
	// The button that limits the height of a long code block (the message sets its words and state).
	fold: string;
}

const button = (data: string, text: string, extra: Record<string, string> = {}): Element => ({
	type: 'element',
	tagName: 'button',
	properties: { type: 'button', className: ['btn', 'btn-ghost', 'btn-sm'], [data]: '', ...extra },
	children: [{ type: 'text', value: text }]
});

// Code blocks get a head with the language, a button that limits the height of a long block, and a copy button. HTML and SVG code also gets "Preview / Code" and "Open large":
// the message shows the page in a closed frame in place of the code once the block is closed (8.3.3).
// Mermaid code becomes a diagram that the message draws once its block is closed, from the source kept in its <pre>;
// until then a note says that the diagram is being prepared. (The source cannot go in an attribute: DOMPurify removes
// attribute values with "-->", as arrows in Mermaid have.)
function codeBlocks(labels: MarkdownLabels, lines: string[], lineBase: number) {
	return () => (tree: Root) => {
		visit(tree, 'element', (node: Element, index, parent) => {
			if (node.tagName !== 'pre' || !parent || index === undefined) return;
			const code = node.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
			if (!code) return;
			const classes = (code.properties.className as string[] | undefined) ?? [];
			const language = classes.find((name) => name.startsWith('language-'))?.slice(9) ?? '';
			const source = textOf(code);
			const position = node.position;
			const start = position?.start;
			const end = position?.end;
			const fence = start && /^(`{3,}|~{3,})/.exec(lines[start.line - 1]?.slice(start.column - 1) ?? '')?.[0];
			const closing = end && /^[>\t ]*(`+|~+)[\t ]*$/.exec(lines[end.line - 1]?.slice(0, end.column - 1) ?? '')?.[1];
			const closed = fence && closing && closing[0] === fence[0] && closing.length >= fence.length && start && end &&
				end.line - start.line > (source ? source.split(/\r\n?|\n/).length - 1 : 0);
			const codePosition = { dataCodeKey: start ? `${lineBase + start.line}:${start.column}` : '', ...(fence && !closed ? { dataOpen: '' } : {}) };
			if (language === 'mermaid') {
				parent.children[index] = {
					type: 'element',
					tagName: 'div',
					properties: { className: ['mermaid-block'], ...codePosition },
					children: [
						{ type: 'element', tagName: 'p', properties: { className: ['diagram-wait'] }, children: [{ type: 'text', value: labels.diagramWait }] },
						{ ...node, children: [code] }
					]
				};
				return;
			}
			const page = language === 'html' || language === 'svg';
			const buttons: Element[] = [];
			if (page) {
				buttons.push({
					type: 'element',
					tagName: 'span',
					properties: { className: ['view-toggle'], role: 'group', ariaLabel: `${labels.preview} / ${labels.code}` },
					children: [button('dataView', labels.preview, { value: 'preview', ariaPressed: 'false' }), button('dataView', labels.code, { value: 'code', ariaPressed: 'true' })]
				});
				buttons.push(button('dataEnlarge', labels.enlarge));
			}
			buttons.push(button('dataFold', '', { ariaLabel: labels.fold, title: labels.fold, ariaExpanded: 'true' }));
			buttons.push(button('dataCopy', labels.copy));
			parent.children[index] = {
				type: 'element',
				tagName: 'div',
				properties: { className: ['codeblock'], dir: 'ltr', ...codePosition, ...(page ? { dataPage: language } : {}) },
				children: [
					{ type: 'element', tagName: 'div', properties: { className: ['codeblock-head'] }, children: [{ type: 'element', tagName: 'span', properties: {}, children: [{ type: 'text', value: language || 'text' }] }, ...buttons] },
					{ ...node, properties: { ...node.properties, tabIndex: 0 } }
				]
			};
		});
	};
}

export function textOf(node: Element | Text, withCode = true): string {
	if (node.type === 'text') return node.value;
	if (!withCode && node.tagName === 'code') return '';
	return node.children.map((child) => (child.type === 'element' || child.type === 'text' ? textOf(child, withCode) : '')).join('');
}

// Links open outside the app, never in its window.
function safeLinks() {
	return (tree: Root) => {
		visit(tree, 'element', (node: Element) => {
			if (node.tagName !== 'a') return;
			node.properties.target = '_blank';
			node.properties.rel = 'noopener noreferrer';
		});
	};
}

// The title of a link or a picture shows in a tip of ours, not in the one of Windows (TipHost.svelte).
function ownTips() {
	return (tree: Root) => {
		visit(tree, 'element', (node: Element) => {
			if (!node.properties.title) return;
			node.properties.dataTip = node.properties.title;
			delete node.properties.title;
		});
	};
}

// Each paragraph, heading, list, quote and table takes its direction from its own first letters (dir="auto"), so an
// English answer runs left to right in the Hebrew window and the other way around (plan 6, messages; U-07).
const blocks = new Set(['p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'th', 'td', 'dt', 'dd']);
// The browser leaves out the text of a child that has a direction of its own, so "auto" on a list, a table or a quote sees no
// letters and falls back to left to right: bullets, the first column and the line of the quote on the wrong side. So these say
// one direction themselves.
const holders = new Set(['ul', 'ol', 'table', 'blockquote']);
// Hebrew titles make a Hebrew table, also when its cells are names of models and numbers.
function holderDirection(node: Element) {
	const head = node.tagName === 'table' ? node.children.find((child) => child.type === 'element' && child.tagName === 'thead') : undefined;
	return head && directionOf(textOf(head as Element)) === 'rtl' ? 'rtl' : directionOf(textOf(node));
}
function autoDirection() {
	return (tree: Root) => {
		visit(tree, 'element', (node: Element, _index, parent) => {
			if (!blocks.has(node.tagName) || node.properties.dir !== undefined) return;
			if (node.tagName === 'li' || (parent?.type === 'element' && parent.tagName === 'li' && node.tagName === 'p')) return;
			node.properties.dir = (holders.has(node.tagName) ? holderDirection(node) : undefined) ?? 'auto';
		});
	};
}

// The direction of the first letter, but a text that is mostly Hebrew stays right to left when it starts with an English name.
export function directionOf(text: string): 'rtl' | 'ltr' | undefined {
	const letters = text.match(/\p{L}/gu);
	if (!letters) return undefined;
	const rtl = letters.filter((letter) => /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(letter));
	return letters[0] === rtl[0] || rtl.length > letters.length / 2 ? 'rtl' : 'ltr';
}

// Text with $...$, $$...$$, \( \) or \[ \] may have math. A plain price like "$5" is not enough on its own.
export function hasMath(text: string): boolean {
	return /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(^|[^\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)/.test(text);
}

type MathPlugins = { remark: PluggableList; rehype: PluggableList };
let math: Promise<MathPlugins> | null = null;
let mathNow: MathPlugins | null = null;

function loadMath(): Promise<MathPlugins> {
	math ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')]).then(
		([remarkMath, rehypeKatex]) => (mathNow = { remark: [remarkMath.default], rehype: [[rehypeKatex.default, { throwOnError: false, strict: 'ignore' }]] }),
		(reason) => {
			math = null;
			throw reason;
		}
	);
	return math;
}

// Loads the math when one of the texts may have some.
export async function loadFor(texts: () => Iterable<string>): Promise<void> {
	if (mathNow) return;
	for (const text of texts()) {
		if (needsMathNormalization(text) || hasMath(text)) return void (await loadMath());
	}
}

// The common languages, and the ones a Windows user meets in answers about running models.
const languages = { ...common, cmake, dockerfile, dos, nginx, powershell };
// The tables of all these languages take longer to build than a message takes to draw, so they are built once.
let colorTables: ReturnType<typeof rehypeHighlight> | undefined;
const colorCode = () => (colorTables ??= rehypeHighlight({ detect: false, languages }));

const parser = (extra: MathPlugins | null) => unified()
		.use(remarkParse)
		.use(remarkGfm)
		.use(extra?.remark ?? []);

const toHtml = (breaks: boolean) => unified()
		.use(breaks ? [remarkBreaks] : [])
		.use(remarkRehype, { handlers: { html(_state, node, parent) {
			// Models write <br> for a new line in a table cell. Other HTML stays text.
			if (/^<br\s*\/?>$/i.test(node.value.trim())) return { type: 'element', tagName: 'br', properties: {}, children: [] };
			const literal: Text = { type: 'text', value: node.value };
			if (parent && ['root', 'blockquote', 'listItem'].includes(parent.type)) {
				return { type: 'element', tagName: 'p', properties: { className: ['literal-html'] }, children: [literal] };
			}
			return literal;
		} } });

function processor(labels: MarkdownLabels, extra: MathPlugins | null, breaks: boolean, withCode: boolean, lines: string[], lineBase: number) {
	return toHtml(breaks)
		.use(extra?.rehype ?? [])
		.use(withCode ? [colorCode] : [])
		.use(codeBlocks(labels, lines, lineBase))
		.use(safeLinks)
		.use(ownTips)
		.use(autoDirection)
		.use(rehypeStringify);
}

// The text of a message for a file (features/export): no buttons, and a direction of its own for each block. Without colors, as in a
// Word file, math stays as its source. With them it becomes MathML, which needs no fonts.
export async function documentTree(text: string, options: { colors: boolean; direction: 'auto' | 'rtl' | 'ltr' }): Promise<Root> {
	const source = mathSource(text);
	const withMath = hasMath(source);
	const math = withMath ? await loadMath() : null;
	const tree = parser(math).parse(source);
	const katex: PluggableList = options.colors && withMath ? [[(await import('rehype-katex')).default, { throwOnError: false, strict: 'ignore', output: 'mathml' }]] : [];
	return toHtml(true)
		.use(() => (root: Root) => {
			visit(root, 'element', (node: Element, index, parent) => {
				// The box of a task, as a sign: a file has no fields.
				if (node.tagName === 'input' && parent && index !== undefined) {
					parent.children[index] = { type: 'text', value: node.properties.checked ? '\u2612' : '\u2610' };
					return;
				}
				if (node.tagName === 'pre') node.properties.dir = 'ltr';
				if (!blocks.has(node.tagName) || node.tagName === 'li' || (parent?.type === 'element' && parent.tagName === 'li')) return;
				// Code and formulas are always from left to right, so only the words around them count.
				const direction = options.direction === 'auto' ? directionOf(textOf(node, false)) : options.direction;
				if (direction) node.properties.dir = direction;
			});
		})
		.use(katex)
		.use(options.colors ? [colorCode] : [])
		.use(safeLinks)
		.run(tree) as Promise<Root>;
}

export function documentHtml(tree: Root): string {
	return sanitize(unified().use(rehypeStringify).stringify(tree));
}

export function sanitize(html: string): string {
	return DOMPurify.sanitize(html, {
		ADD_ATTR: ['target', 'data-copy', 'data-view', 'data-enlarge', 'data-fold', 'data-page', 'tabindex', 'dir'],
		FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'iframe', 'object', 'embed'],
		USE_PROFILES: { html: true, mathMl: true, svg: true }
	});
}

// The text with every kind of math as $...$, but not inside code.
function mathSource(text: string): string {
	const literal: { start: number; end: number }[] = [];
	if (needsMathNormalization(text)) {
		visit(parser(null).parse(text), ['code', 'inlineCode', 'html'], (node) => {
			const start = node.position?.start.offset;
			const end = node.position?.end.offset;
			if (start !== undefined && end !== undefined) literal.push({ start, end });
		});
	}
	return normalizeMath(text, literal);
}

export interface MarkdownBlock {
	key: number;
	source: string;
	render: () => string;
}

// The blocks of a text, or null when the math it has is not loaded yet.
export function markdownBlocks(text: string, labels: MarkdownLabels, breaks = true, offset = 0, lineBase = 0): MarkdownBlock[] | null {
	const source = mathSource(text);
	const extra = hasMath(source) ? mathNow : null;
	if (!extra && hasMath(source)) return null;
	const tree = parser(extra).parse(source);
	// References and footnotes share state across the document.
	let hasDefinitions = false;
	let hasCode = false;
	visit(tree, ['definition', 'footnoteDefinition', 'code'], (node) => {
		if (node.type === 'code') hasCode = true;
		else hasDefinitions = true;
		if (hasCode && hasDefinitions) return EXIT;
	});
	const renderer = processor(labels, extra, breaks, hasCode, source.split(/\r\n?|\n/), lineBase);
	const render = (root: MarkdownRoot) => withIcons(sanitize(String(renderer.stringify(renderer.runSync(root)))));
	const blocks = hasDefinitions ? [{ key: offset, source, render: () => render(tree) }] : tree.children.map((node) => {
		const start = node.position!.start;
		const end = node.position!.end;
		return {
			key: offset + start.offset!,
			source: source.slice(start.offset, end.offset),
			render: () => render({ type: 'root', children: [node] })
		};
	});
	return blocks;
}

export async function prepareMarkdown(text: string, labels: MarkdownLabels, breaks = true, offset = 0, lineBase = 0): Promise<MarkdownBlock[]> {
	const blocks = markdownBlocks(text, labels, breaks, offset, lineBase);
	if (blocks) return blocks;
	await loadMath();
	return markdownBlocks(text, labels, breaks, offset, lineBase) ?? [];
}

// The finished messages that were drawn, as clean HTML, so a conversation that opens again does not read its text again. The ones
// that were not needed for the longest time leave first.
const KEPT_LETTERS = 2_000_000;
const kept = new Map<string, { blocks: MarkdownBlock[]; letters: number }>();
let keptLetters = 0;

// "look" is what changes the HTML of the same text: the language of the buttons.
export function finishedBlocks(text: string, labels: MarkdownLabels, breaks: boolean, look: string): MarkdownBlock[] | null {
	const name = `${look}:${breaks}\n${text}`;
	const old = kept.get(name);
	if (old) {
		kept.delete(name);
		kept.set(name, old);
		return old.blocks;
	}
	let letters = name.length;
	const blocks = markdownBlocks(text, labels, breaks)?.map(({ key, source, render }) => {
		const html = render();
		letters += source.length + html.length;
		return { key, source, render: () => html };
	});
	if (!blocks) return null;
	if (letters > KEPT_LETTERS / 4) return blocks;
	kept.set(name, { blocks, letters });
	keptLetters += letters;
	for (const [first, { letters: size }] of kept) {
		if (keptLetters <= KEPT_LETTERS) break;
		kept.delete(first);
		keptLetters -= size;
	}
	return blocks;
}

export async function renderMarkdown(text: string, labels: MarkdownLabels, breaks = true): Promise<string> {
	return (await prepareMarkdown(text, labels, breaks)).map((block) => block.render()).join('\n');
}

// The icons of the buttons in a code head. Only our own buttons match: a "<" in a message is always written as an entity.
function withIcons(html: string): string {
	return html.replace(/<button [^>]*data-(copy|enlarge|fold)=""[^>]*>/g, (tag, kind: string) => `${tag}<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icons[kind === 'copy' ? 'copy' : kind === 'fold' ? 'collapseVertical' : 'expand']}</svg>`);
}
