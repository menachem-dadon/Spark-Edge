// Wave UI-11, part 3: the pages, drawings and diagrams in the answers of a model.
import { describe, expect, it } from 'vitest';
import { artifactReader, artifactsIn, drawingPage, matchBlocks } from '$lib/features/chat/artifacts';
import type { ChatMessage } from '$lib/features/chat/types';
import { fileStem } from '$lib/files';

const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``;
const page = (title: string, body = 'x') => `<!doctype html>\n<html><head><title>${title}</title></head><body><h1>Other</h1>${body}</body></html>`;
const drawing = (title: string, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><title>${title}</title>${more}</svg>`;
const says = (id: string, content: string, role: ChatMessage['role'] = 'assistant'): ChatMessage => ({ id, parent: null, children: [], role, content, created_at: 1 });
const found = (text: string) => artifactsIn(text).map(({ type, title }) => [type, title]);

describe('the blocks of a message and its artifacts', () => {
	it('go together in their order, also with the same code twice and with other spaces', () => {
		const made = [{ code: 'a\n  b', id: 1 }, { code: 'c', id: 2 }, { code: 'c', id: 3 }];
		expect(matchBlocks(['x', 'a\nb', 'c', 'y', 'c'], made).map((item) => item?.id)).toEqual([undefined, 1, 2, undefined, 3]);
		expect(matchBlocks(['c'], made).map((item) => item?.id)).toEqual([2]);
		expect(matchBlocks(['c'], [])).toEqual([undefined]);
	});
});

describe('what counts as an artifact', () => {
	it('a page, a drawing and a diagram, each with its own name', () => {
		const text = ['Three.', fence('html', page('Shop &amp; more')), fence('svg', drawing('Hive')), fence('mermaid', '---\ntitle: "Request"\n---\nflowchart TD\n A --> B')].join('\n\n');
		expect(found(text)).toEqual([['html', 'Shop & more'], ['svg', 'Hive'], ['mermaid', 'Request']]);
	});

	it('takes the name from the code first, and from the heading above when the code has none', () => {
		expect(found(`## The *plan*\n\n${fence('mermaid', 'flowchart TD\n A --> B')}`)).toEqual([['mermaid', 'The plan']]);
		expect(found(`**Second try:**\n${fence('mermaid', 'pie showData title Pets\n "a": 1')}`)).toEqual([['mermaid', 'Pets']]);
		expect(found(fence('html', '<body><h1>Only\n  a heading</h1></body>'))).toEqual([['html', 'Only a heading']]);
		expect(found(fence('mermaid', 'graph LR\n A --> B'))).toEqual([['mermaid', '']]);
	});

	it('knows a page or a drawing in a block with another language', () => {
		expect(found(fence('', page('A')))).toEqual([['html', 'A']]);
		expect(found(fence('xml', `<?xml version="1.0"?>\n${drawing('B')}`))).toEqual([['svg', 'B']]);
		expect(found(fence('html', drawing('C')))).toEqual([['svg', 'C']]);
	});

	it('leaves out short examples, other code, and a block that is not closed', () => {
		expect(found(fence('html', '<b>bold</b>'))).toEqual([]);
		expect(found(fence('python', 'print("<html>")'))).toEqual([]);
		expect(found(fence('xml', '<a><b/></a>'))).toEqual([]);
		expect(found(`\`\`\`html\n${page('A')}`)).toEqual([]);
		expect(found('Use `<html>` here')).toEqual([]);
	});

	it('reads a block inside a list or a quote, and one with a longer fence', () => {
		const inside = page('In').split('\n').map((line) => `   ${line}`).join('\n');
		expect(artifactsIn(`1. Page:\n\n   \`\`\`html\n${inside}\n   \`\`\``)).toEqual([{ type: 'html', title: 'In', code: page('In') }]);
		expect(found(`> \`\`\`svg\n> ${drawing('Q')}\n> \`\`\``)).toEqual([['svg', 'Q']]);
		expect(artifactsIn(`~~~~html\n${page('T')}\n~~~\n~~~~`)[0]?.code).toBe(`${page('T')}\n~~~`);
	});
});

describe('versions', () => {
	it('the same kind and name in a later answer is a new version', () => {
		const read = artifactReader();
		const path = [says('u', 'q', 'user'), says('a', fence('html', page('Shop', '1'))), says('b', fence('html', page('shop', '2')))];
		const { all, places } = read(path);
		expect([...all.values()].map((item) => item.versions.map((version) => version.message))).toEqual([['a', 'b']]);
		expect(places.get('a')).toEqual([{ key: 'html|shop|1', version: 0 }]);
		expect(places.get('b')).toEqual([{ key: 'html|shop|1', version: 1 }]);
	});

	it('another kind or name, two in one answer, and one without a name stay apart', () => {
		const read = artifactReader();
		const two = `${fence('html', page('Shop', '1'))}\n${fence('html', page('Shop', '2'))}`;
		const { all } = read([says('a', two), says('b', fence('svg', drawing('Shop'))), says('c', fence('mermaid', 'graph LR\n A-->B')), says('d', fence('mermaid', 'graph LR\n A-->C'))]);
		expect([...all.values()].map((item) => item.versions.length)).toEqual([1, 1, 1, 1, 1]);
	});

	it('the same code again is not a new version, and only answers count', () => {
		const read = artifactReader();
		const code = fence('html', page('Shop'));
		const { all, places } = read([says('a', code), says('u', code, 'user'), says('b', code)]);
		expect([...all.values()].map((item) => item.versions.length)).toEqual([1]);
		expect(places.get('u')).toBeUndefined();
		expect(places.get('b')).toEqual([{ key: 'html|shop|1', version: 0 }]);
	});

	it('follows an answer that is still written', () => {
		const read = artifactReader();
		const text = fence('html', page('Shop'));
		expect(read([says('a', text.slice(0, -4))]).all.size).toBe(0);
		expect(read([says('a', text)]).all.size).toBe(1);
		expect(read([says('b', '')]).all.size).toBe(0);
	});
});

describe('files', () => {
	it('a drawing gets a page of its own, without the line of XML', () => {
		expect(drawingPage(`<?xml version="1.0"?>\n${drawing('A')}`)).toMatch(/^<!doctype html><style>.*<\/style>\s*<svg/);
	});

	it('a file name has no characters or names that Windows keeps for itself', () => {
		expect(fileStem('a/b: "c"?')).toBe('a b c');
		expect(fileStem(' ..hidden. ')).toBe('hidden');
		expect(fileStem('CON')).toBe('_CON');
		expect(fileStem('???')).toBe('Spark Edge');
		expect(fileStem('\u05e9'.repeat(200))).toHaveLength(80);
	});
});
