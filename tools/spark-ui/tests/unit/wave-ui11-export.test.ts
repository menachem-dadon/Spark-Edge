// Wave UI-11, part 3: conversations as Markdown, as a page for PDF, and as a Word file.
import { Blob as FileBlob } from 'node:buffer';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readDocx } from '$lib/features/chat/docx';
import type { ChatMessage, Conversation } from '$lib/features/chat/types';
import { unzip } from '$lib/features/chat/zip';
import { closeCode, describe as documentOf, type ExportOptions, type ExportWords } from '$lib/features/export/document';
import { splitByDirection, toDocx, xmlText, type DocxOptions } from '$lib/features/export/to-docx';
import { conversationHtml, pageHtml } from '$lib/features/export/to-html';
import { toMarkdown } from '$lib/features/export/to-markdown';
import { crc32, freeName, zipFiles } from '$lib/features/export/zip-writer';

beforeAll(() => void vi.stubGlobal('Blob', FileBlob));

const HE = '\u05e9\u05dc\u05d5\u05dd';
const options: ExportOptions = { direction: 'auto', engine: true, thinking: false, files: true };
const words: ExportWords = {
	locale: 'en', dir: 'ltr', you: 'You', answer: 'Answer', untitled: 'New', thinking: 'Thinking', files: 'Files',
	about: (_at, models) => `Date, ${models}`, model: (id) => id.toUpperCase(), engine: (timings, tools) => [timings?.predicted_n, ...tools].filter(Boolean).join(' ')
};

function conversation(...messages: Partial<ChatMessage>[]): Conversation {
	const list = messages.map((message, index): ChatMessage => ({ id: `m${index}`, parent: index ? `m${index - 1}` : null, children: index < messages.length - 1 ? [`m${index + 1}`] : [], role: index % 2 ? 'assistant' : 'user', content: '', created_at: 1, ...message }));
	return { id: 'c', name: 'My <talk>', created_at: 1, updated_at: 1, pinned: false, model: 'm', settings: {}, messages: list, current: list.at(-1)?.id ?? null, revision: 1 };
}

const write = (text: string, more: Partial<ExportOptions> = {}) => documentOf(conversation({ content: 'q' }, { content: text, model: 'm' }), { ...options, ...more }, words);
const docxOptions: DocxOptions = { direction: 'auto', files: true, userMarkdown: true, picture: async () => null, drawing: async () => null };

async function parts(blob: Blob): Promise<Map<string, string>> {
	const files = await unzip(new Uint8Array(await blob.arrayBuffer()), { limit: 1e8 });
	return new Map(await Promise.all(files.map(async ({ name, blob: data }) => [name, await data.text()] as const)));
}

async function word(text: string, more: Partial<DocxOptions> = {}, about: Partial<ExportOptions> = {}): Promise<string> {
	const files = await parts(await toDocx(write(text, about), words, { ...docxOptions, ...more }));
	for (const [name, xml] of files) {
		if (!/\.(xml|rels)$/.test(name)) continue;
		expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror'), name).toBeNull();
	}
	return files.get('word/document.xml')!;
}

describe('zip', () => {
	it('is read back, with names in Hebrew and a file that does not shrink', async () => {
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
		const blob = await zipFiles([{ name: `${HE}/a.md`, data: 'x'.repeat(5000) }, { name: 'b', data: 'q' }]);
		expect(blob.size).toBeLessThan(600);
		expect(await parts(blob)).toEqual(new Map([[`${HE}/a.md`, 'x'.repeat(5000)], ['b', 'q']]));
	});

	it('gives each file a name of its own', () => {
		const taken = new Set<string>();
		expect([freeName(taken, 'Talk', '.md'), freeName(taken, 'talk', '.md'), freeName(taken, 'Talk', '.md')]).toEqual(['Talk.md', 'talk (2).md', 'Talk (3).md']);
	});
});

describe('what goes in', () => {
	it('the shown path, an answer with tools as one, and only what was asked for', () => {
		const talk = conversation({ content: 'hi', extra: [{ type: 'pdf', name: 'a.pdf' }] }, { content: 'I look.', reasoning: 'deep', model: 'm', timings: { predicted_n: 5 } }, { role: 'tool', content: 'result', tool: { name: 'read_file', state: 'done' } }, { role: 'assistant', content: 'Found.', model: 'm', timings: { predicted_n: 7 } });
		const all = documentOf(talk, { ...options, thinking: true }, words);
		expect(all.about).toBe('Date, M');
		expect(all.parts.map((part) => [part.who, part.name, part.text, part.thinking, part.engine])).toEqual([['user', 'You', 'hi', '', ''], ['model', 'M', 'I look.\n\nFound.', 'deep', '12 read_file']]);
		expect(documentOf(talk, { ...options, engine: false }, words).parts[1]).toMatchObject({ thinking: '', engine: '' });
	});

	it('an answer with nothing in it is left out, and code that was cut is closed', () => {
		expect(documentOf(conversation({ content: 'q' }, { content: '', finish: 'error' }), options, words).parts).toHaveLength(1);
		expect(closeCode('a\n```js\nlet x')).toBe('a\n```js\nlet x\n```');
		expect(closeCode('~~~~\n~~~\n```')).toBe('~~~~\n~~~\n```\n~~~~');
		expect(closeCode('```\na\n```')).toBe('```\na\n```');
		expect(closeCode('```a``` b')).toBe('```a``` b');
	});
});

describe('Markdown', () => {
	it('keeps the text of the model, and links to the files beside it', () => {
		const talk = conversation({ content: 'see', extra: [{ type: 'image', name: 'a [1].png', attachment: 'x' }, { type: 'text', name: 'b.txt', text: 't' }] }, { content: '- a\n- b', model: 'm', reasoning: 'one\n\ntwo', timings: { predicted_n: 5 } });
		const document = documentOf(talk, { ...options, thinking: true }, words);
		expect(toMarkdown(document, words, (file) => (file.type === 'image' ? 'My talk files/a 1.png' : undefined))).toBe([
			'# My \\<talk\\>', '*Date, M*', '**You:**', 'Files: ![a \\[1\\].png](<My talk files/a 1.png>), b.txt', 'see', '**Answer (M):**', '> **Thinking:**\n>\n> one\n>\n> two', '- a\n- b', '*5*'
		].join('\n\n') + '\n');
	});
});

describe('the page for PDF', () => {
	const html = (text: string, more = {}) => conversationHtml(write(text), words, { direction: 'auto', files: true, userMarkdown: true, draw: async () => null, ...more });

	it('gives each block a direction, keeps code left to right, and has no buttons or scripts', async () => {
		const page = new DOMParser().parseFromString(await html(`${HE} abc\n\nEnglish\n\n\`\`\`js\nlet a = 1; // ${HE}\n\`\`\`\n\n<script>alert(1)</script>\n\n- ${HE}`), 'text/html');
		expect([...page.querySelectorAll('.model .body > *')].map((node) => [node.tagName, node.getAttribute('dir')])).toEqual([['P', 'rtl'], ['P', 'ltr'], ['PRE', 'ltr'], ['P', 'ltr'], ['UL', 'rtl']]);
		expect(page.querySelectorAll('button, script')).toHaveLength(0);
		expect(page.querySelector('.hljs-keyword')?.textContent).toBe('let');
		expect(page.querySelector('h1')?.textContent).toBe('My <talk>');
		const forced = new DOMParser().parseFromString(await html(`English\n\n\`\`\`\nx\n\`\`\``, { direction: 'rtl' }), 'text/html');
		expect([...forced.querySelectorAll('.model .body > *')].map((node) => node.getAttribute('dir'))).toEqual(['rtl', 'ltr']);
	});

	it('the direction comes from the words, not from code or a formula', async () => {
		const page = new DOMParser().parseFromString(await html(`\`npm install\` ${HE}\n\n$abcdef$ ${HE}\n\n- [x] a`), 'text/html');
		expect([...page.querySelectorAll('.model .body > *')].map((node) => node.getAttribute('dir'))).toEqual(['rtl', 'rtl', 'ltr']);
		expect(page.querySelector('li')?.textContent?.trim()).toBe('\u2612 a');
	});

	it('writes math as MathML, and a diagram as a drawing or as its code', async () => {
		expect(await html('so $a^2$ is')).toContain('<msup>');
		const diagram = '```mermaid\ngraph TD\n A-->B\n```';
		expect(await html(diagram, { draw: async (source: string) => `<svg data-source="${source.trim().length}"></svg>` })).toContain('<div class="drawing"><svg data-source="15">');
		expect(await html(diagram)).toContain('graph TD');
	});

	it('loads only the pictures of the conversation', async () => {
		const talk = conversation({ content: 'see ![x](https://example.com/x.png)', extra: [{ type: 'image', name: '"a".png', attachment: 'f00' }, { type: 'pdf', name: 'b.pdf', attachment: 'f01' }] });
		const document = documentOf(talk, options, words);
		const page = new DOMParser().parseFromString(await conversationHtml(document, words, { direction: 'auto', files: true, userMarkdown: true, draw: async () => null }), 'text/html');
		expect(page.querySelector('.pics img')?.getAttribute('src')).toMatch(/\/api\/attachments\/f00$/);
		expect(page.querySelector('.names')?.textContent).toBe('Files: b.pdf');
		const without = await conversationHtml(document, words, { direction: 'auto', files: false, userMarkdown: true, draw: async () => null });
		expect(without).not.toContain('class="pics"');
		expect(without).toContain('&#34;a&#34;.png, b.pdf');
	});

	it('is one page with a style, for one conversation or many', () => {
		const page = pageHtml('A & B', ['<article></article>', '<article></article>'], words);
		expect(page).toMatch(/^<!doctype html><html lang="en" dir="ltr">/);
		expect(page).toContain('<title>A &#38; B</title>');
	});
});

describe('Word', () => {
	it('splits a line into Hebrew and English, and spaces go with the words around them', () => {
		const show = (text: string, base: 'rtl' | 'ltr') => splitByDirection(text, base).map((piece) => `${piece.rtl ? 'R' : 'L'}:${piece.text.replaceAll(HE, 'h')}`);
		expect(show(`${HE} ${HE}, Spark Edge 3.5 ${HE}.`, 'rtl')).toEqual(['R:h h, ', 'L:Spark Edge', 'R: 3.5 h.']);
		expect(show(`see ${HE} now`, 'ltr')).toEqual(['L:see ', 'R:h', 'L: now']);
		expect(show(`${HE}-1.2GB (${HE})`, 'rtl')).toEqual(['R:h-', 'L:1.2GB', 'R: (h)']);
		expect(show('12, 13', 'rtl')).toEqual(['R:12, 13']);
	});

	it('leaves out what XML cannot hold', () => {
		expect(xmlText('a\u0000\u0008<b>&"\ud800\uffff\n')).toBe('a&#60;b&#62;&#38;&#34;\ufffd\n');
	});

	it('writes headings, styles, links, lists, tables, quotes and code', async () => {
		const xml = await word([
			`# ${HE}`, `**bold** *it* ~~no~~ \`x < 1\` [site](https://example.com/?a=1&b=2) [bad](javascript:alert(1))`, '3. three\n4. four\n   - inner\n\n     more', `| ${HE} | b |\n|---|---:|\n| ${HE} | 2 |`, '> quote\n>\n> > deeper', '```js\nif (a < b) {\n\tgo();\n}\n```', '---', 'x[^1]\n\n[^1]: note', '- [x] done'
		].join('\n\n'));
		expect(xml).toContain('<w:pStyle w:val="Heading3"/><w:bidi/>');
		expect(xml).toContain('<w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">bold</w:t>');
		expect(xml).toContain('<w:rStyle w:val="Hyperlink"/>');
		expect(xml.match(/<w:hyperlink /g)).toHaveLength(1);
		expect(xml).toContain('<w:bidiVisual/>');
		expect(xml).toContain('<w:ilvl w:val="1"/>');
		expect(xml).toContain('<w:pStyle w:val="Quote"/><w:ind w:left="560"/>');
		expect(xml).toContain('if (a &#60; b) {</w:t><w:br/><w:tab/>');
		expect(xml).toContain('\u2612');
		expect(xml).not.toContain('javascript:');
	});

	it('each list starts from its own number', async () => {
		const files = await parts(await toDocx(write('3. a\n\nx\n\n1. b\n\ny\n\n- c'), words, docxOptions));
		const lists = files.get('word/numbering.xml')!;
		expect([...lists.matchAll(/<w:startOverride w:val="(\d+)"/g)].map((match) => match[1])).toEqual(['3', '1']);
		expect(lists.match(/<w:num /g)).toHaveLength(3);
	});

	it('a formula is its text, a diagram is a picture or its code', async () => {
		expect(await word('so $a^2$ is')).toContain('a^2');
		const picture = { data: new Blob(['png']), extension: 'png' as const, width: 1280, height: 400 };
		const xml = await word('```mermaid\ngraph TD\n```', { drawing: async () => picture });
		// Too wide for the page: half the size, in the units of Word.
		expect(xml).toContain('<wp:extent cx="6096000" cy="1905000"/>');
		expect(await word('```mermaid\ngraph TD\n```')).toContain('graph TD');
	});

	it('the program reads its own file back', async () => {
		const file = await toDocx(write(`## Head\n\n${HE} and more\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |`), words, docxOptions);
		const text = await readDocx(file);
		for (const piece of ['Head', `${HE} and more`, '- one', '- two', '| 1 | 2 |']) expect(text).toContain(piece);
	});
});
