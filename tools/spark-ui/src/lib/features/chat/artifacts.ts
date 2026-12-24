// Finds what a model made in its answers: pages (HTML), drawings (SVG) and diagrams (Mermaid). Nothing is saved: they are read
// from the code blocks of the messages, so old conversations have them too.
import type { IconName } from '$lib/design-system/icons';
import type { ChatMessage } from './types';

export type ArtifactType = 'html' | 'svg' | 'mermaid';

export const ARTIFACT_ICONS: Record<ArtifactType, IconName> = { html: 'code', svg: 'photo', mermaid: 'diagram' };

export interface ArtifactVersion {
	// The message that wrote it.
	message: string;
	code: string;
}

export interface Artifact {
	key: string;
	type: ArtifactType;
	// Empty when nothing in the code or above it gives a name.
	title: string;
	versions: ArtifactVersion[];
}

export interface ArtifactPlace {
	key: string;
	version: number;
}

export interface Artifacts {
	all: Map<string, Artifact>;
	// What each message made, in its order.
	places: Map<string, ArtifactPlace[]>;
}

interface Found {
	type: ArtifactType;
	title: string;
	code: string;
}

// A drawing in the middle of a page of its own, so it runs in the same closed frame as a page. fill: it takes all of the frame.
export function drawingPage(code: string, fill = false): string {
	const size = fill ? 'svg[viewBox]{width:100%;height:100%}' : 'svg:not([width]){width:min(100%,600px)}';
	return `<!doctype html><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;padding:20px;box-sizing:border-box}svg{max-width:100%;max-height:100%}${size}</style>${code.replace(/^\s*<\?xml[^>]*>|<!doctype[^>]*>/gi, '')}`;
}

// What the code block of an artifact shows in its head.
export interface MadeBlock extends ArtifactPlace {
	type: ArtifactType;
	name: string;
	code: string;
	// How many versions it has.
	count: number;
	// It shows beside the conversation now.
	open: boolean;
}

// Which artifact each code block of a message is, in the order of the message. The page keeps the code of a block inside a list
// or a quote with other spaces, so spaces alone do not make a difference.
export function matchBlocks<Item extends { code: string }>(blocks: readonly string[], made: readonly Item[]): (Item | undefined)[] {
	const same = (one: string, other: string) => one === other || one.replace(/\s+/g, ' ').trim() === other.replace(/\s+/g, ' ').trim();
	let next = 0;
	return blocks.map((code) => {
		const at = made.findIndex((item, index) => index >= next && same(code, item.code));
		if (at < 0) return undefined;
		next = at + 1;
		return made[at];
	});
}

const OPEN = /^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const HEADING = /^[ \t>]{0,3}(?:#{1,6}[ \t]+(.+?)[ \t#]*|\*\*(.+?)\*\*:?|__(.+?)__:?)[ \t]*$/;
const PAGE = /<(?:!doctype|html|head|body|style|script)\b/i;
const TITLE_MAX = 80;
// A short piece of HTML is an example inside an explanation, not a page.
const PAGE_LINES = 10;

function typeOf(language: string, code: string): ArtifactType | null {
	const start = code.trimStart().slice(0, 400);
	if (language === 'mermaid') return code.trim() ? 'mermaid' : null;
	const drawing = /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!doctype svg[^>]*>\s*)*<svg\b/i.test(start) && /<\/svg>\s*$/i.test(code);
	if (['svg', 'html', 'htm', 'xml', ''].includes(language) && drawing) return 'svg';
	if (language === 'html' || language === 'htm') return PAGE.test(code) || code.split('\n').filter((line) => line.trim()).length >= PAGE_LINES ? 'html' : null;
	return language === '' && /^<(?:!doctype html|html)\b/i.test(start) ? 'html' : null;
}

const clean = (title: string | null | undefined) => {
	const text = (title ?? '').replace(/\s+/g, ' ').trim();
	return text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX).trimEnd()}...` : text;
};

function mermaidTitle(code: string): string {
	const front = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(code)?.[1];
	const named = (front && /^title:[ \t]*(.+)$/m.exec(front)?.[1]) || /^[ \t]*accTitle:[ \t]*(.+)$/m.exec(code)?.[1] || /^[ \t]*(?:pie[ \t]+(?:showData[ \t]+)?)?title[ \t:]+(.+)$/m.exec(code)?.[1];
	return clean(named?.trim().replace(/^(["'])(.*)\1$/, '$2'));
}

function titleOf(type: ArtifactType, code: string): string {
	if (type === 'mermaid') return mermaidTitle(code);
	// A parsed document that is never shown: it runs and loads nothing.
	const page = new DOMParser().parseFromString(code, 'text/html');
	if (type === 'svg') return clean(page.querySelector('svg > title')?.textContent || page.querySelector('svg')?.getAttribute('aria-label'));
	return clean(page.querySelector('head > title')?.textContent || page.querySelector('h1')?.textContent);
}

// The closed code blocks of a text that are artifacts.
export function artifactsIn(text: string, nameOf: (type: ArtifactType, code: string) => string = titleOf): Found[] {
	if (!/`{3}|~{3}/.test(text)) return [];
	const result: Found[] = [];
	let heading = '';
	let open: { mark: string; language: string; indent: number; lines: string[] } | null = null;
	for (const line of text.split(/\r\n?|\n/)) {
		if (!open) {
			const fence = OPEN.exec(line);
			if (fence) open = { mark: fence[2]!, language: fence[3]!.toLowerCase(), indent: fence[1]!.length, lines: [] };
			else {
				const found = HEADING.exec(line);
				if (found) heading = clean((found[1] ?? found[2] ?? found[3])?.replace(/[*_`]/g, ''));
			}
			continue;
		}
		const inner = line.replace(/^[ \t>]*/, '').trimEnd();
		if (inner.length >= open.mark.length && inner === open.mark[0]!.repeat(inner.length)) {
			const code = open.lines.join('\n');
			const type = typeOf(open.language, code);
			if (type) result.push({ type, code, title: nameOf(type, code) || heading });
			open = null;
			continue;
		}
		// A block inside a list or a quote is moved in as its first line is.
		const prefix = /^[ \t>]*/.exec(line.slice(0, open.indent))![0].length;
		open.lines.push(line.slice(prefix));
	}
	return result;
}

// Reads a conversation again and again while an answer is written, and looks only at the messages that changed.
export function artifactReader(): (path: readonly ChatMessage[]) => Artifacts {
	let known = new Map<string, { content: string; found: Found[] }>();
	const names = new Map<string, string>();
	const nameOf = (type: ArtifactType, code: string) => {
		const key = `${type}\n${code}`;
		let name = names.get(key);
		if (name === undefined) {
			name = titleOf(type, code);
			if (names.size > 200) names.clear();
			names.set(key, name);
		}
		return name;
	};
	return (path) => {
		const next: typeof known = new Map();
		const all = new Map<string, Artifact>();
		const places = new Map<string, ArtifactPlace[]>();
		for (const message of path) {
			if (message.role !== 'assistant' || !message.content) continue;
			const { id, content } = message;
			const old = known.get(id);
			const found = old?.content === content ? old.found : artifactsIn(content, nameOf);
			next.set(id, { content, found });
			if (!found.length) continue;
			const used = new Map<string, number>();
			places.set(id, found.map(({ type, title, code }, index) => {
				// The same kind with the same name in a later answer is a new version. Two in one answer stay apart, and so does one without a name.
				const name = `${type}|${title.toLowerCase()}`;
				const number = (used.get(name) ?? 0) + 1;
				used.set(name, number);
				const key = title ? `${name}|${number}` : `${id}|${index}`;
				const artifact = all.get(key) ?? { key, type, title, versions: [] };
				all.set(key, artifact);
				artifact.title = title;
				if (artifact.versions.at(-1)?.code !== code) artifact.versions.push({ message: id, code });
				return { key, version: artifact.versions.length - 1 };
			}));
		}
		known = next;
		return { all, places };
	};
}
