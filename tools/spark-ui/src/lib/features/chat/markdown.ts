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
import { visit } from 'unist-util-visit';
import type { Element, Root, Text } from 'hast';
import { icons } from '$lib/design-system/icons';
import { normalizeMath } from './math-text';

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
function codeBlocks(labels: MarkdownLabels) {
	return () => (tree: Root) => {
		visit(tree, 'element', (node: Element, index, parent) => {
			if (node.tagName !== 'pre' || !parent || index === undefined) return;
			const code = node.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
			if (!code) return;
			const classes = (code.properties.className as string[] | undefined) ?? [];
			const language = classes.find((name) => name.startsWith('language-'))?.slice(9) ?? '';
			const source = textOf(code);
			if (language === 'mermaid') {
				parent.children[index] = {
					type: 'element',
					tagName: 'div',
					properties: { className: ['mermaid-block'] },
					children: [
						{ type: 'element', tagName: 'p', properties: { className: ['diagram-wait'] }, children: [{ type: 'text', value: labels.diagramWait }] },
						{ type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'text', value: source }] }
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
			buttons.push(button('dataFold', labels.fold, { ariaExpanded: 'true' }));
			buttons.push(button('dataCopy', labels.copy));
			parent.children[index] = {
				type: 'element',
				tagName: 'div',
				properties: { className: ['codeblock'], dir: 'ltr', ...(page ? { dataPage: language } : {}) },
				children: [
					{ type: 'element', tagName: 'div', properties: { className: ['codeblock-head'] }, children: [{ type: 'element', tagName: 'span', properties: {}, children: [{ type: 'text', value: language || 'text' }] }, ...buttons] },
					{ ...node, properties: { ...node.properties, tabIndex: 0 } }
				]
			};
		});
	};
}

function textOf(node: Element | Text): string {
	if (node.type === 'text') return node.value;
	return node.children.map((child) => (child.type === 'element' || child.type === 'text' ? textOf(child) : '')).join('');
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

// Each paragraph, heading, list, quote and table takes its direction from its own first letters (dir="auto"), so an
// English answer runs left to right in the Hebrew window and the other way around (plan 6, messages; U-07).
const blocks = new Set(['p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'th', 'td', 'dt', 'dd']);
function autoDirection() {
	return (tree: Root) => {
		visit(tree, 'element', (node: Element) => {
			if (blocks.has(node.tagName) && node.properties.dir === undefined) node.properties.dir = 'auto';
		});
	};
}

// Text with $...$, $$...$$, \( \) or \[ \] may have math. A plain price like "$5" is not enough on its own.
export function hasMath(text: string): boolean {
	return /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(^|[^\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)/.test(text);
}

type MathPlugins = { remark: PluggableList; rehype: PluggableList };
let math: Promise<MathPlugins> | null = null;

function loadMath(): Promise<MathPlugins> {
	math ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')]).then(([remarkMath, rehypeKatex]) => ({
		remark: [remarkMath.default],
		rehype: [[rehypeKatex.default, { throwOnError: false, strict: 'ignore' }]]
	}));
	return math;
}

// The common languages, and the ones a Windows user meets in answers about running models.
const languages = { ...common, cmake, dockerfile, dos, nginx, powershell };

function processor(labels: MarkdownLabels, extra: MathPlugins | null, breaks: boolean) {
	return unified()
		.use(remarkParse)
		.use(remarkGfm)
		.use(breaks ? [remarkBreaks] : [])
		.use(extra?.remark ?? [])
		.use(remarkRehype)
		.use(extra?.rehype ?? [])
		.use(rehypeHighlight, { detect: false, languages })
		.use(codeBlocks(labels))
		.use(safeLinks)
		.use(autoDirection)
		.use(rehypeStringify);
}

export function sanitize(html: string): string {
	return DOMPurify.sanitize(html, {
		ADD_ATTR: ['target', 'data-copy', 'data-view', 'data-enlarge', 'data-fold', 'data-page', 'tabindex', 'dir'],
		FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'select', 'iframe', 'object', 'embed'],
		USE_PROFILES: { html: true, mathMl: true, svg: true }
	});
}

export async function renderMarkdown(text: string, labels: MarkdownLabels, breaks = true): Promise<string> {
	const source = normalizeMath(text);
	const extra = hasMath(source) ? await loadMath() : null;
	const file = await processor(labels, extra, breaks).process(source);
	return withIcons(sanitize(String(file)));
}

// The icons of the buttons in a code head. Only our own buttons match: a "<" in a message is always written as an entity.
function withIcons(html: string): string {
	return html.replace(/<button [^>]*data-(copy|enlarge)="">/g, (tag, kind: string) => `${tag}<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icons[kind === 'copy' ? 'copy' : 'expand']}</svg>`);
}
