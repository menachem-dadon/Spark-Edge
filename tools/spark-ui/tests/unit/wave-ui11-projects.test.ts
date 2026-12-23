// Wave UI-11, part 2: projects, their files (zip, Word), and projects in a backup.
import { Blob as FileBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '$lib/api/client';
import { copyOf } from '$lib/features/chat/copies';
import { readDocx } from '$lib/features/chat/docx';
import { isDocx, prepareFile, readProjectFile } from '$lib/features/chat/files';
import { importProjects, readTransfer } from '$lib/features/chat/transfer';
import type { Conversation } from '$lib/features/chat/types';
import { unzip, ZipError } from '$lib/features/chat/zip';
import { fileKind, readFiles } from '$lib/features/projects/project-files';
import { ProjectStore } from '$lib/features/projects/projects.svelte';
import type { Project, ProjectContent } from '$lib/features/projects/types';
import { translate } from '$lib/i18n';
import { LiveState } from '$lib/state/live.svelte';
import { docxOf, fileOf, zipOf } from './zip-file';

beforeEach(() => void vi.stubGlobal('Blob', FileBlob));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const p = (text: string, settings = '') => `<w:p>${settings && `<w:pPr>${settings}</w:pPr>`}<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

describe('a zip', () => {
	const files = { 'a.txt': 'first', 'folder/b.txt': '\u05e9\u05dc\u05d5\u05dd' };
	const texts = async (list: { name: string; blob: Blob }[]) => Object.fromEntries(await Promise.all(list.map(async ({ name, blob }) => [name, await blob.text()])));

	it('opens packed and stored files, and only the ones that were asked for', async () => {
		expect(await texts(await unzip(zipOf(files), { limit: 1000 }))).toEqual(files);
		expect(await texts(await unzip(zipOf(files, { stored: true }), { limit: 1000 }))).toEqual(files);
		expect(await texts(await unzip(zipOf(files), { limit: 1000, only: (name) => name.startsWith('folder/') }))).toEqual({ 'folder/b.txt': files['folder/b.txt'] });
	});

	it('stops at a small zip with a huge file inside', async () => {
		const bomb = zipOf({ 'a.txt': 'x'.repeat(2_000_000), 'b.txt': 'y'.repeat(2_000_000) });
		expect(bomb.length).toBeLessThan(10_000);
		await expect(unzip(bomb, { limit: 1_000_000 })).rejects.toThrow(ZipError);
		// The limit is for all the files together.
		await expect(unzip(bomb, { limit: 3_000_000 })).rejects.toThrow(ZipError);
		await expect(unzip(bomb, { limit: 5_000_000 })).resolves.toHaveLength(2);
		await expect(unzip(zipOf({ 'a.txt': 'x'.repeat(100) }, { stored: true }), { limit: 50 })).rejects.toThrow(ZipError);
	});

	it('refuses a file that is not a zip, or a cut one', async () => {
		await expect(unzip(new Uint8Array(50), { limit: 100 })).rejects.toThrow(ZipError);
		await expect(unzip(new Uint8Array(), { limit: 100 })).rejects.toThrow(ZipError);
		await expect(unzip(zipOf(files).slice(30), { limit: 1000 })).rejects.toThrow();
	});
});

describe('a Word file', () => {
	const read = (body: string, notes?: string, styles?: string) => readDocx(fileOf(docxOf(body, notes, styles), 'a.docx'));

	it('gives headings, lists, tables, tabs and lines', async () => {
		const table = `<w:tbl><w:tblPr/><w:tr><w:tc>${p('Name')}</w:tc><w:tc>${p('Price')}</w:tc></w:tr><w:tr><w:tc>${p('a|b')}${p('c')}</w:tc><w:tc>${p('5')}</w:tc></w:tr></w:tbl>`;
		const body = p('Title', '<w:pStyle w:val="Heading1"/>') + p('One ') + p('item', '<w:numPr><w:ilvl w:val="0"/></w:numPr>') + p('') + '<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>' + table;
		expect(await read(body)).toBe('# Title\n\nOne\n\n- item\n\na\tb\nc\n\n| Name | Price |\n| --- | --- |\n| a\\|b c | 5 |');
	});

	it('knows headings and lists by the names of the styles, as Word in Hebrew gives them other ids', async () => {
		const styles = '<w:style w:styleId="1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="a3"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>';
		const none = '<w:pStyle w:val="a3"/><w:numPr><w:numId w:val="0"/></w:numPr>';
		expect(await read(p('Title', '<w:pStyle w:val="1"/>') + p('item', '<w:pStyle w:val="a3"/>') + p('text', none), '', styles)).toBe('# Title\n\n- item\n\ntext');
	});

	it('joins the runs of a word, and keeps what was added but not what was deleted', async () => {
		const body = `<w:p><w:r><w:t>\u05e9\u05dc</w:t></w:r><w:r><w:t>\u05d5\u05dd</w:t></w:r><w:ins><w:r><w:t xml:space="preserve"> new</w:t></w:r></w:ins><w:del><w:r><w:delText>gone</w:delText><w:t>gone</w:t></w:r></w:del><w:hyperlink><w:r><w:t xml:space="preserve"> link</w:t></w:r></w:hyperlink></w:p>`;
		expect(await read(body)).toBe('\u05e9\u05dc\u05d5\u05dd new link');
	});

	it('reads a text box once, and the notes at the end', async () => {
		const shape = `<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>${p('in a box')}</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>${p('in a box')}</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
		const noted = '<w:p><w:r><w:t>Text</w:t><w:footnoteReference w:id="2"/></w:r></w:p>';
		const text = await read(shape + noted, `<w:footnote w:type="separator" w:id="-1">${p('line')}</w:footnote><w:footnote w:id="2">${p('The note')}</w:footnote>`);
		expect(text.trim()).toBe('in a box\n\nText[^2]\n\n[^2]: The note');
	});

	it('refuses a document with a DOCTYPE, a broken one, and another kind of zip', async () => {
		const bad = (xml: string) => readDocx(fileOf(zipOf({ 'word/document.xml': xml }), 'a.docx'));
		await expect(bad('<!DOCTYPE x [<!ENTITY a "aaa">]><w:document/>')).rejects.toThrow('doctype');
		await expect(bad('<w:document')).rejects.toThrow();
		await expect(readDocx(fileOf(zipOf({ 'other.txt': 'x' }), 'a.docx'))).rejects.toThrow('document');
	});

	it('is attached to a message as text, and other Office files are refused', async () => {
		expect([isDocx({ name: 'A.DOCX' }), isDocx({ name: 'a.doc' })]).toEqual([true, false]);
		const settings = { maxImageMegapixels: 0, pdfAsImage: false, pdfDpi: 150 };
		const can = { vision: false, audio: false, video: false };
		const upload = vi.fn();
		const office = 'application/vnd.openxmlformats-officedocument.';
		const word = await prepareFile(fileOf(docxOf(p('Hello')), 'a.docx', `${office}wordprocessingml.document`), settings, can, upload);
		expect(word).toMatchObject({ attachment: { type: 'text', name: 'a.docx', text: 'Hello' } });
		expect(await prepareFile(fileOf('not a zip', 'a.docx'), settings, can, upload)).toEqual({ problem: 'unreadable', name: 'a.docx' });
		expect(await prepareFile(fileOf(zipOf({ 'xl/a.xml': '<a/>' }), 'a.xlsx', `${office}spreadsheetml.sheet`), settings, can, upload)).toEqual({ problem: 'unreadable', name: 'a.xlsx' });
		expect(upload).not.toHaveBeenCalled();
	});
});

describe('the files of a project', () => {
	it('keeps the text only, and says what cannot be read', async () => {
		expect(await readProjectFile(fileOf('int main() {}', 'a.cpp'))).toEqual({ text: 'int main() {}' });
		expect(await readProjectFile(fileOf('plain words', 'NOTES'))).toEqual({ text: 'plain words' });
		expect(await readProjectFile(fileOf(docxOf(p('Hello')), 'a.docx'))).toEqual({ text: 'Hello' });
		expect(await readProjectFile(fileOf('x', 'a.png', 'image/png'))).toEqual({ problem: 'unreadable' });
		expect(await readProjectFile(fileOf('  \n', 'a.txt', 'text/plain'))).toEqual({ problem: 'empty' });
		expect(await readProjectFile(fileOf('broken', 'a.docx'))).toEqual({ problem: 'unreadable' });
	});

	it('goes on after a file that failed', async () => {
		const tell = vi.fn();
		const taken: string[] = [];
		await readFiles([fileOf('x', 'a.png', 'image/png'), fileOf('', 'b.txt', 'text/plain'), fileOf('ok', 'c.txt'), fileOf('ok', 'd.txt')], tell, ({ name }) => {
			if (name === 'c.txt') throw new Error('disk');
			taken.push(name);
		});
		expect(taken).toEqual(['d.txt']);
		expect(tell.mock.calls.map(([key, params]) => [key, (params as { name: string }).name])).toEqual([['project.fileUnreadable', 'a.png'], ['project.fileEmpty', 'b.txt'], ['chat.fileFailed', 'c.txt']]);
	});

	it('names the kind of a file', () => {
		const t = (key: Parameters<typeof translate>[1]) => translate('en', key);
		expect(['a.PDF', 'a.docx', 'a.md', 'a.py'].map((name) => fileKind(name, t))).toEqual(['PDF', 'Word', 'Text', 'Code']);
	});
});

const project = (id: string, extra: Partial<Project> = {}): Project => ({ id, name: `Name ${id}`, instructions: '', model: '', files: [], created_at: 1, updated_at: 1, revision: 1, ...extra });
const live = (revision = 1) => {
	const state = new LiveState();
	state.apply('projects', { revision });
	return state;
};
const listed = (projects: Project[], revision = 1) => vi.spyOn(api, 'getProjects').mockResolvedValue({ projects, revision });

describe('the projects of the window', () => {
	it('reads the list once, and again after another window changed it', async () => {
		const get = listed([project('a')]);
		const state = live();
		const store = new ProjectStore(state);
		await Promise.all([store.load(), store.load()]);
		await store.load();
		expect(get).toHaveBeenCalledTimes(1);
		get.mockResolvedValue({ projects: [], revision: 2 });
		state.apply('projects', { revision: 2 });
		await store.load();
		expect(store.list).toEqual([]);
		expect(store.find('a')).toBeUndefined();
	});

	it('reads again when a change came during the first read', async () => {
		let answer: (value: { projects: Project[]; revision: number }) => void = () => {};
		const get = vi.spyOn(api, 'getProjects').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue({ projects: [project('a')], revision: 2 });
		const state = live();
		const store = new ProjectStore(state);
		const first = store.load();
		state.apply('projects', { revision: 2 });
		const second = store.load();
		answer({ projects: [], revision: 1 });
		await Promise.all([first, second]);
		expect(store.list.map((item) => item.id)).toEqual(['a']);
		expect(get).toHaveBeenCalledTimes(2);
	});

	it('gives the model the project as it is now, and does not go on without it', async () => {
		const get = listed([project('a', { instructions: 'Short.' })]);
		const content = vi.spyOn(api, 'getProject').mockResolvedValue({ ...project('a', { instructions: 'Short.' }), files: [{ id: 'f', name: 'a.md', size: 1, text: 'A' }] } as ProjectContent);
		const state = live();
		const store = new ProjectStore(state);
		expect(await store.context('a')).toEqual({ instructions: 'Short.', files: [{ id: 'f', name: 'a.md', size: 1, text: 'A' }] });
		await store.context('a');
		expect(content).toHaveBeenCalledTimes(1);
		get.mockResolvedValue({ projects: [project('a', { revision: 2 })], revision: 2 });
		state.apply('projects', { revision: 2 });
		await store.context('a');
		expect(content).toHaveBeenCalledTimes(2);
		// A project that was deleted adds nothing. A list that cannot be read stops the message.
		expect(await store.context('gone')).toBeUndefined();
		get.mockRejectedValue(new ApiError(500, 'disk'));
		await expect(new ProjectStore(live()).context('a')).rejects.toThrow('disk');
	});

	it('counts with the model when it runs, and shares the count between the files', async () => {
		listed([]);
		vi.spyOn(api, 'getProject').mockResolvedValue({ ...project('a'), files: [{ id: 'f', name: 'a.md', size: 1, text: 'x'.repeat(3000) }, { id: 'g', name: 'b.md', size: 1, text: 'x'.repeat(1000) }] } as ProjectContent);
		const fetched = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ input_tokens: 2000 }));
		vi.stubGlobal('fetch', fetched);
		const store = new ProjectStore(live());
		const guess = await store.size(project('a'), '');
		expect(guess.exact).toBe(false);
		expect(fetched).not.toHaveBeenCalled();
		const size = await store.size(project('a'), 'm');
		expect(size).toMatchObject({ total: 2000, exact: true });
		expect((size.byFile.f ?? 0) / (size.byFile.g ?? 1)).toBeCloseTo((guess.byFile.f ?? 0) / (guess.byFile.g ?? 1), 1);
		expect(size.files).toBeLessThanOrEqual(2000);
		fetched.mockResolvedValue(new Response('{}', { status: 409 }));
		expect(await store.size(project('a'), 'm')).toEqual(guess);
	});

	it('saves over a change of something else, and refuses a change of the same field', async () => {
		const get = listed([project('a')]);
		const update = vi.spyOn(api, 'updateProject').mockRejectedValueOnce(new ApiError(409, 'changed')).mockImplementation(async (_id, changes, revision) => project('a', { ...changes, revision: revision + 1 }));
		const store = new ProjectStore(live());
		await store.load();
		const known = project('a');
		get.mockResolvedValue({ projects: [project('a', { model: 'other', revision: 5 })], revision: 2 });
		expect((await store.save(known, { instructions: 'mine' })).revision).toBe(6);
		expect(update.mock.calls.map(([, , revision]) => revision)).toEqual([1, 5]);
		get.mockResolvedValue({ projects: [project('a', { instructions: 'theirs', revision: 7 })], revision: 3 });
		update.mockRejectedValueOnce(new ApiError(409, 'changed'));
		await expect(store.save(known, { instructions: 'mine' })).rejects.toThrow('changed');
		expect(update).toHaveBeenCalledTimes(3);
	});

	it('forgets a project that another window deleted a moment ago', async () => {
		listed([project('a'), project('b')]);
		vi.spyOn(api, 'deleteProject').mockRejectedValueOnce(new ApiError(404, 'gone')).mockRejectedValueOnce(new ApiError(500, 'disk'));
		const store = new ProjectStore(live());
		await store.load();
		await store.remove('a');
		await expect(store.remove('b')).rejects.toThrow('disk');
		expect(store.list.map((item) => item.id)).toEqual(['b']);
	});
});

describe('projects in a backup', () => {
	const lines = (...items: unknown[]) => fileOf(items.map((item) => JSON.stringify(item)).join('\n'), 'a.jsonl');
	const whole = (id: string) => ({ ...project(id), files: [{ id: 'f', name: 'a.md', size: 1, text: 'A' }] });

	it('reads them with their files, also from the zip, and leaves out broken ones', async () => {
		const items = [{ type: 'spark-edge-conversations', version: 1 }, { type: 'conversation', conversation: { id: 'c', name: 'n', messages: [], project: 'a' } }, { type: 'project', project: whole('a') }, { type: 'project', project: { id: 'broken' } }];
		const found = await readTransfer(lines(...items));
		expect(found.projects).toEqual([whole('a')]);
		expect(found.items[0]?.conversation.project).toBe('a');
		const packed = await readTransfer(fileOf(zipOf({ 'x/conversations.jsonl': items.map((item) => JSON.stringify(item)).join('\n') }), 'a.zip'));
		expect(packed.projects).toEqual([whole('a')]);
	});

	it('leaves the ones that are already there', async () => {
		const create = vi.spyOn(api, 'createProject').mockResolvedValueOnce(project('a')).mockRejectedValueOnce(new ApiError(409, 'there')).mockRejectedValueOnce(new ApiError(500, 'disk'));
		expect(await importProjects([whole('a'), whole('b'), whole('c')])).toEqual({ done: 1, skipped: 1, failed: 1 });
		expect(create.mock.calls[0]?.[0]).toMatchObject({ id: 'a', files: [{ name: 'a.md', text: 'A' }] });
	});

	it('keeps a copy of a conversation in its project, with its summary', () => {
		const source: Conversation = { id: 's', name: 'S', created_at: 1, updated_at: 1, model: 'm', settings: {}, project: 'a', current: 'n', revision: 1, messages: [
			{ id: 'm', parent: null, children: ['n'], role: 'user', content: 'q', created_at: 1, compact: { summary: 'x', model: 'm', created_at: 2, seen: 'n' } },
			{ id: 'n', parent: 'm', children: [], role: 'assistant', content: 'a', created_at: 1 }
		] } as Conversation;
		const copy = copyOf(source, 'Copy');
		expect(copy.project).toBe('a');
		expect(copy.messages[0]?.compact).toMatchObject({ summary: 'x', seen: copy.messages[1]?.id });
	});
});
