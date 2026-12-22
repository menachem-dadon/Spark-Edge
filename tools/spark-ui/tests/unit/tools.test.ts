// Wave UI-5: the logic of tools. What the model gets, what goes back to it, what a conversation shows, and the files of servers
// and of conversations.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '$lib/api/client';
import { buildPreEncode, buildRequest } from '$lib/features/chat/request';
import { chatDefaults } from '$lib/features/chat/settings';
import { findPrompts, replaceTrigger, triggerAt } from '$lib/features/chat/suggest';
import { cleanTitle, helperTitleBody, ownTitleBody, TITLE_FOLLOW_UP, titlePrompt } from '$lib/features/chat/title';
import { argumentsOf, cutResult, filesOf as attachmentsOf, infoOf, longestResult, notRun, resultsAfter, runCall, withIds, type ToolKit } from '$lib/features/chat/tool-run';
import { finishOf, roundsOf, textOf, timingsOf, turnsOf, type Answer } from '$lib/features/chat/turns';
import type { Attachment, ChatMessage } from '$lib/features/chat/types';
import { allTools, canAlwaysAllow, globalSources, iconOf, rowValue, sourceOf, toolsFor } from '$lib/features/tools/catalog';
import { callLabel } from '$lib/features/tools/messages';
import { expandTemplate, filesOf, nameOfUri, promptContent, variablesOf } from '$lib/features/tools/resources';
import { joinCommand, readServers } from '$lib/features/tools/servers-file';
import { conversationOff, ownTools, parseCustomTools, patchToolSettings, readToolSettings, sourcesOff, toolDefaults, toolLimits } from '$lib/features/tools/settings';
import type { McpServer, ToolDefinition, ToolEntry } from '$lib/features/tools/types';
import { partsAround, readAttachment } from '$lib/features/tools/window-tools';
import { translate } from '$lib/i18n';

const define = (name: string): ToolDefinition => ({ type: 'function', function: { name, description: '', parameters: { type: 'object', properties: {} } } });

function entry(name: string, extra: Partial<ToolEntry> = {}): ToolEntry {
	return { name, source: 'builtin', tool: name, kind: 'read', permission: 'always', definition: define(name), ...extra };
}

function message(id: string, parent: string | null, role: ChatMessage['role'], extra: Partial<ChatMessage> = {}): ChatMessage {
	return { id, parent, children: [], role, content: id, created_at: 1, ...extra };
}

const call = (id: string, name: string, text = '{}') => ({ index: 0, id, type: 'function' as const, function: { name, arguments: text } });

describe('the settings of the tools', () => {
	it('reads missing and wrong values as the defaults, and keeps numbers in their limits', () => {
		expect(readToolSettings(undefined)).toEqual(toolDefaults);
		const read = readToolSettings({ builtin: { javascript: 'sometimes', time: 'yes', math: false }, folder: { depth: 400 }, behavior: { timeout: -5, max_rounds: '7' }, custom: 5 });
		expect(read.builtin).toEqual({ ...toolDefaults.builtin, math: false });
		expect(read.folder.depth).toBe(toolLimits.depth[1]);
		expect(read.behavior.timeout).toBe(0);
		expect(read.behavior.max_rounds).toBe(0);
		expect(read.custom).toBe('');
	});

	it('keeps the round and timeout defaults while disabling tools in a fresh profile', () => {
		expect(toolDefaults.behavior.max_rounds).toBe(0);
		expect(toolDefaults.behavior.timeout).toBe(60);
		expect(toolDefaults.builtin.conversations).toBe(false);
		expect(toolDefaults.behavior.mcp).toBe(false);
		// 0 is a valid choice: no limit
		expect(toolLimits.max_rounds[0]).toBe(0);
		expect(toolLimits.timeout[0]).toBe(0);
		expect(readToolSettings({ behavior: { max_rounds: 0, timeout: 0 } }).behavior).toMatchObject({ max_rounds: 0, timeout: 0 });
		// a user who chose the old default keeps it
		expect(patchToolSettings(undefined, { behavior: { max_rounds: 10, timeout: 30 } })).toMatchObject({ behavior: { max_rounds: 10, timeout: 30 } });
	});

	it('keeps downgradable settings explicit and restores folder permissions when re-enabled', () => {
		const stored = patchToolSettings({ folder: { enabled: true, read: true } }, { folder: { enabled: false } });
		expect(stored).toMatchObject({ version: 1, builtin: { computer: false, math: false }, behavior: { mcp: false },
			folder: { enabled: false, read: false, write: false, shell: false, permissions: { read: true, write: false, shell: false } } });
		expect(patchToolSettings(stored, { folder: { enabled: true } })).toMatchObject({ folder: { enabled: true, read: true, write: false, shell: false } });
	});

	it('has the same defaults and limits as the manager', () => {
		const source = readFileSync('../sparkmoe/tool-center.cpp', 'utf8');
		const header = readFileSync('../sparkmoe/tool-center.h', 'utf8');
		const limits = (key: string) => {
			const match = new RegExp(`"${key}", result\\.\\w+, (\\d+), (\\d+)\\)`).exec(source);
			return [Number(match?.[1]), Number(match?.[2])];
		};
		expect(limits('timeout')).toEqual([...toolLimits.timeout]);
		expect(limits('depth')).toEqual([...toolLimits.depth]);
		expect(header).toContain(`timeout_seconds = ${toolDefaults.behavior.timeout};`);
		expect(header).toContain(`conversations = ${toolDefaults.builtin.conversations};`);
		expect(header).toContain(`approve_changes = ${toolDefaults.behavior.approve_changes};`);
		expect(header).toContain(`depth = ${toolDefaults.folder.depth};`);
	});

	it('takes custom tools only when every one is a function with a proper name', () => {
		expect(parseCustomTools('  ')).toEqual([]);
		expect(parseCustomTools(JSON.stringify([define('get_weather')]))).toHaveLength(1);
		for (const bad of ['{', '{}', '[1]', '[{"type":"function","function":{"name":"two words"}}]', '[{"type":"function","function":{"name":"a","parameters":[]}}]']) expect(parseCustomTools(bad)).toBeNull();
	});

	it('reads the sources a conversation turned off', () => {
		expect(sourcesOff({ toolsOff: ['folder', 3] })).toEqual(['folder']);
		expect(sourcesOff({})).toEqual([]);
	});

	it('requires explicit permission to offer the attachment reader', () => {
		expect(allTools([], toolDefaults)).toEqual([]);
		const settings = readToolSettings({ builtin: { attachments: true } });
		expect(allTools([], settings).map((item) => item.name)).toContain('read_attachment');
	});

	it('keeps the custom tools that are off for every conversation (8.3.8)', () => {
		expect(readToolSettings({ custom_off: ['a', 'a', 2] }).custom_off).toEqual(['a']);
		expect(patchToolSettings(undefined, { custom_off: ['get_weather'] })).toMatchObject({ custom_off: ['get_weather'] });
		expect(patchToolSettings({ custom_off: ['get_weather'] }, { custom_off: [] })).not.toHaveProperty('custom_off');
		const settings = { ...toolDefaults, custom: JSON.stringify([define('get_weather'), define('get_news')]), custom_off: ['get_weather'] };
		expect(allTools([], settings).filter((item) => item.source === 'custom').map((item) => item.name)).toEqual(['get_news']);
	});

	it('a conversation follows the choice of every conversation, unless it has its own (8.3.8)', () => {
		expect(ownTools({})).toBe(false);
		expect(conversationOff({ toolsOff: ['folder'], toolsOwn: false })).toEqual([]);
		expect(conversationOff({ toolsOff: ['folder'], toolsOwn: true })).toEqual(['folder']);
		// A conversation from before that turned tools off keeps that choice.
		expect(ownTools({ toolsOff: ['folder'] })).toBe(true);
		expect(ownTools({ toolsOff: [] })).toBe(false);
		expect(ownTools({ toolsOwn: true })).toBe(true);
		expect(conversationOff({ toolsOff: ['folder'], toolsFollowGlobal: true })).toEqual([]);
	});

	it('lists every source the tools button can turn on, also the ones that are off', () => {
		const settings = readToolSettings({ builtin: { computer: false, javascript: 'block' }, folder: { path: 'D:/work', read: false }, custom: JSON.stringify([define('get_weather')]), custom_off: ['get_weather'] });
		const servers = [{ id: 's1', name: 'files', enabled: false }] as unknown as Parameters<typeof globalSources>[1];
		expect(globalSources(settings, servers).map((item) => [item.source, item.on])).toEqual([
			['builtin:computer_status', false],
			['builtin:run_javascript', false],
			['builtin:search_conversations', false],
			['builtin:symbolic_math', false],
			['builtin:read_attachment', false],
			['folder', false],
			['mcp', false],
			['mcp:s1', false],
			['builtin:get_weather', false]
		]);
		expect(globalSources(toolDefaults, []).map((item) => item.source)).toContain('folder');
	});
});

describe('the tools a model gets', () => {
	const managed = [entry('computer_status'), entry('read_media', { source: 'folder' }), entry('move', { source: 'mcp', server: 's1', kind: 'files', permission: 'ask' }), entry('gone', { source: 'mcp', server: 's1', permission: 'block' })];
	const context = { supported: true as boolean | null, off: [] as string[], files: false, vision: false, audio: false };
	const names = (list: ToolEntry[]) => list.map((item) => item.name);

	it('gives nothing to a model whose template has no tools, or when that is not known', () => {
		expect(toolsFor(managed, toolDefaults, { ...context, supported: false })).toEqual([]);
		expect(toolsFor(managed, toolDefaults, { ...context, supported: null })).toEqual([]);
	});

	it('leaves out blocked tools, sources that are off, and tools with nothing to work on', () => {
		const settings = readToolSettings({ builtin: { computer: true, javascript: 'always', math: true, attachments: true },
			behavior: { mcp: true }, folder: { enabled: true, read: true } });
		expect(names(toolsFor(managed, settings, context))).toEqual(['computer_status', 'move', 'run_javascript', 'symbolic_math']);
		expect(names(toolsFor(managed, settings, { ...context, files: true, vision: true }))).toEqual(['computer_status', 'read_media', 'move', 'run_javascript', 'symbolic_math', 'read_attachment']);
		expect(names(toolsFor(managed, settings, { ...context, off: ['mcp:s1', 'builtin:run_javascript'] }))).toEqual(['computer_status', 'symbolic_math']);
	});

	it('does not let a custom tool replace a real one', () => {
		const settings = { ...toolDefaults, custom: JSON.stringify([define('computer_status'), define('get_weather')]) };
		const custom = allTools(managed, settings).filter((item) => item.source === 'custom');
		expect(names(custom)).toEqual(['get_weather']);
		expect(custom.map(sourceOf)).toEqual(['builtin:get_weather']);
	});

	it('offers "always" only when it would work', () => {
		expect(canAlwaysAllow('read', true)).toBe(true);
		expect(canAlwaysAllow('unknown', true)).toBe(false);
		expect(canAlwaysAllow('files', false)).toBe(true);
	});

	it('shows the value that tells the most in the closed row', () => {
		expect(rowValue('move', '{"path":"a.txt","to":"b"}', undefined, 'path')).toBe('a.txt');
		expect(rowValue('move', '{"path":"a.txt","to":"b"}', 'to', 'path')).toBe('b');
		expect(rowValue('grep_search', '{"pattern":"x\\ny"}', '', 'path')).toBe('x');
		expect(rowValue('move', '{"count":3}', 'count', '')).toBe('3');
		for (const bad of ['', '[', '[]', '{"path":{}}']) expect(rowValue('move', bad, undefined, 'path')).toBe('');
	});

	it('keeps its own icons away from a server that uses the same name', () => {
		expect(iconOf('computer_status', 'builtin')).toBe('gauge');
		expect(iconOf('computer_status', 'mcp')).toBe('tool');
	});

	it('still names a call of the time tool in an older chat, without offering the tool', () => {
		const t = (key: Parameters<typeof translate>[1]) => translate('en', key);
		expect(callLabel({ name: 'current_time', source: 'builtin' }, true, t)).toBe('Checked the time and date');
		expect(callLabel({ name: 'current_time', source: 'builtin' }, false, t)).toBe('Check the time and date');
		expect(iconOf('current_time', 'builtin')).toBe('clock');
		expect(callLabel({ name: 'current_time', source: 'mcp' }, true, t)).toBe('Use a tool');
		expect(globalSources(toolDefaults, []).map((item) => item.name)).not.toContain('current_time');
	});
});

describe('one call of a tool', () => {
	const kit: ToolKit = { entries: [entry('computer_status')], definitions: [], revoked: new Set(), files: [], math: true, vision: false, audio: false, maxText: 50 };
	const run = (item: ToolEntry | undefined, values: Record<string, unknown> | null = {}, signal = new AbortController().signal) => runCall(item, 'computer_status', values, { conversation: 'c', approved: false, kit, signal });
	const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })));

	it('reads the arguments, also when there are none', () => {
		expect(argumentsOf(call('1', 'a', ''))).toEqual({});
		expect(argumentsOf(call('1', 'a', '{"x":1}'))).toEqual({ x: 1 });
		expect(argumentsOf(call('1', 'a', '[1]'))).toBeNull();
		expect(argumentsOf(call('1', 'a', '{"x":'))).toBeNull();
	});

	it('gives an id to calls that have none or share one', () => {
		let next = 0;
		expect(withIds([call('a', 'x'), call('a', 'y'), { ...call('', 'z'), id: undefined }], () => `new${++next}`).map((item) => item.id)).toEqual(['a', 'new1', 'new2']);
	});

	it('tells the model about a tool that is not there, bad arguments and a custom tool', async () => {
		expect(await run(undefined)).toEqual({ state: 'error', text: expect.stringContaining('computer_status') });
		expect((await run(entry('computer_status'), null)).text).toContain('JSON');
		expect(await run(entry('get_weather', { source: 'custom' }))).toEqual({ state: 'custom', text: notRun.custom });
	});

	it('keeps the result, cut to what fits, without files the model cannot see', async () => {
		answer(200, { text: 'x'.repeat(80), error: false, attachments: [], milliseconds: 5 });
		const long = await run(entry('computer_status'));
		expect(long.state).toBe('done');
		expect(long.text).toContain('[The result was cut: 50 of 80 characters');
		answer(200, { text: 'ok', error: false, attachments: [{ id: 'f', name: 'a.png', mime: 'image/png', size: 1 }], milliseconds: 5 });
		const hidden = await run(entry('computer_status'));
		expect(hidden.text).toContain('cannot see');
		expect(hidden.extra).toBeUndefined();
	});

	it('tells apart an approval, a block, a tool that failed, a stop and a broken connection', async () => {
		answer(409, { error: 'x', reason: 'approval' });
		expect((await run(entry('computer_status'))).state).toBe('approval');
		answer(403, { error: 'x', reason: 'blocked' });
		expect((await run(entry('computer_status'))).state).toBe('blocked');
		answer(504, { error: 'No answer', reason: 'timeout' });
		expect(await run(entry('computer_status'))).toEqual(expect.objectContaining({ state: 'error', text: 'The tool failed: No answer' }));
		const controller = new AbortController();
		controller.abort();
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new DOMException('stopped', 'AbortError'))));
		expect((await run(entry('computer_status'), {}, controller.signal)).state).toBe('stopped');
		// No answer at all: the tool may have done its work, so it is not called a failure.
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
		expect(await run(entry('computer_status'))).toEqual(expect.objectContaining({ state: 'unknown', text: notRun.unknown }));
		vi.unstubAllGlobals();
		expect(new ApiError(1, 'x')).toBeInstanceOf(Error);
	});

	it('fits the longest result to the context', () => {
		expect(longestResult(0)).toBe(64_000);
		expect(longestResult(1000)).toBe(4000);
		expect(longestResult(32_768)).toBe(65_536);
		expect(cutResult('short', 10)).toBe('short');
	});

	it('remembers what the card shows before the tool runs', () => {
		expect(infoOf('x', undefined)).toEqual({ name: 'x', state: 'queued' });
		expect(infoOf('x', entry('x', { source: 'mcp', server_name: 'files', title: 'X', kind: 'files', row_param: 'to' }))).toEqual({ name: 'x', state: 'queued', source: 'mcp', kind: 'files', title: 'X', server_name: 'files', row_param: 'to' });
	});
});

describe('an answer with tools, as the reader sees it', () => {
	const timings = (n: number) => ({ predicted_n: n, predicted_ms: n * 100, prompt_n: 10, prompt_ms: 50, drive_bytes: 5 });
	const path = [
		message('u1', null, 'user'),
		message('a1', 'u1', 'assistant', { content: 'Looking.', finish: 'tool_calls', timings: timings(10), tool_calls: [call('1', 'x'), call('2', 'y')] }),
		message('t1', 'a1', 'tool', { tool_call_id: '1', tool: { name: 'x', state: 'done', milliseconds: 200 } }),
		message('t2', 't1', 'tool', { tool_call_id: '2', tool: { name: 'y', state: 'done', milliseconds: 300 } }),
		message('a2', 't2', 'assistant', { content: 'Done.', finish: 'stop', timings: timings(30) }),
		message('u2', 'a2', 'user'),
		message('a3', 'u2', 'assistant', { content: 'Bye', finish: 'stop' })
	];
	const answers = (list: ChatMessage[]) => turnsOf(list).filter((turn): turn is Answer => turn.kind === 'answer');

	it('joins the messages of one answer, and starts another after a question', () => {
		expect(turnsOf(path).map((turn) => (turn.kind === 'user' ? turn.message.id : `${turn.id}:${turn.parts.length}`))).toEqual(['u1', 'a1:2', 'u2', 'a3:1']);
		const [first] = answers(path);
		expect(first?.parts[0]?.results.map((item) => item.id)).toEqual(['t1', 't2']);
		expect(first && textOf(first)).toBe('Looking.\n\nDone.');
		expect(first && finishOf(first)).toBe('stop');
	});

	it('adds up the numbers of its rounds', () => {
		const [first] = answers(path);
		expect(first && timingsOf(first)).toEqual({ predicted_n: 40, predicted_ms: 4000, prompt_n: 20, prompt_ms: 100, drive_bytes: 10, predicted_per_second: 9.5 });
		expect(first && roundsOf(first)).toEqual([
			{ number: 1, writeMs: 1050, tokens: 10, toolMs: 500 },
			{ number: 2, writeMs: 3050, tokens: 30, toolMs: 0 }
		]);
	});

	it('is stopped when it ends at its tools, and whole when they are only shown', () => {
		const [stopped] = answers(path.slice(0, 4));
		expect(stopped && finishOf(stopped)).toBe('aborted');
		const custom = [path[0], path[1], message('t1', 'a1', 'tool', { tool: { name: 'x', state: 'custom' } })].filter((item) => item !== undefined);
		const [shown] = answers(custom);
		expect(shown && finishOf(shown)).toBe('stop');
		const [asked] = answers(path.slice(0, 2));
		expect(asked && finishOf(asked)).toBe('aborted');
	});

	it('finds the results of one message, and the files of the conversation', () => {
		expect(resultsAfter(path, 'a1').map((item) => item.id)).toEqual(['t1', 't2']);
		expect(resultsAfter(path, 'a2')).toEqual([]);
		const file: Attachment = { type: 'text', name: 'a.txt', size: 1, mime: 'text/plain', text: 'x' };
		expect(attachmentsOf([message('u', null, 'user', { extra: [file] }), message('t', 'u', 'tool', { extra: [file] })])).toEqual([file]);
	});
});

describe('tools in the request to the engine', () => {
	const read = async () => '';
	const tools = [define('x')];
	const options = { model: 'm', vision: false, continueLast: false, tools };
	const asked = (calls: ReturnType<typeof call>[]) => message('a1', 'u1', 'assistant', { content: '', tool_calls: calls });

	it('sends the tools, and keeps them when the model has to answer now', async () => {
		const path = [message('u1', null, 'user')];
		const body = await buildRequest(path, chatDefaults, options, read);
		expect(body.tools).toEqual(tools);
		expect(body).not.toHaveProperty('tool_choice');
		expect(await buildRequest(path, chatDefaults, { ...options, answerNow: true }, read)).toEqual({ ...body, tool_choice: 'none' });
		expect((await buildPreEncode(path, chatDefaults, options, read)).tools).toEqual(tools);
		expect(await buildRequest(path, chatDefaults, { ...options, tools: [] }, read)).not.toHaveProperty('tools');
	});

	it('gives way to a fixed answer format, which the engine refuses together with tools', async () => {
		const body = await buildRequest([message('u1', null, 'user')], { ...chatDefaults, customJson: '{"json_schema":{}}' }, options, read);
		expect(body).not.toHaveProperty('tools');
	});

	it('sends calls with their results, and drops a call without one', async () => {
		const path = [message('u1', null, 'user'), asked([call('1', 'x', '{"bad'), call('2', 'y')]), message('t1', 'a1', 'tool', { content: '', tool_call_id: '1' }), message('a2', 't1', 'assistant')];
		const { messages } = (await buildRequest(path, chatDefaults, options, read)) as { messages: { role: string; content: unknown; tool_calls?: { id: string; function: { arguments: string } }[]; tool_call_id?: string }[] };
		expect(messages.map((item) => item.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
		expect(messages[1]?.tool_calls).toHaveLength(1);
		expect(messages[1]?.tool_calls?.[0]?.function.arguments).toBe('{}');
		expect(messages[2]).toEqual({ role: 'tool', content: '(no result)', tool_call_id: '1' });
	});

	it('leaves out a result whose call was not sent', async () => {
		const path = [message('u1', null, 'user'), message('t1', 'u1', 'tool', { tool_call_id: '9' }), message('u2', 't1', 'user')];
		const { messages } = (await buildRequest(path, chatDefaults, options, read)) as { messages: { role: string }[] };
		expect(messages.map((item) => item.role)).toEqual(['user', 'user']);
	});
});

describe('the files attached to a conversation, for the model', () => {
	const file = (name: string, text?: string, type: Attachment['type'] = 'text'): Attachment => ({ type, name, size: 1, mime: '', ...(text === undefined ? {} : { text }) });
	const can = { vision: false, audio: false };

	it('finds a file by its name, the newest first, and says which ones there are', () => {
		const files = [file('notes.md', 'old'), file('notes.md', 'new'), file('b.txt', 'b')];
		expect(readAttachment({ name: 'NOTES.md' }, files, can).text).toBe('new');
		expect(readAttachment({ name: 'b' }, files, can).text).toBe('b');
		expect(readAttachment({ name: 'zzz' }, files, can)).toEqual({ text: expect.stringContaining('notes.md, b.txt'), error: true });
	});

	it('reads a long file in parts, or around a text', () => {
		const long = 'a'.repeat(12_000) + 'needle' + 'b'.repeat(3000);
		expect(readAttachment({ name: 'x' }, [file('x', long)], can).text).toContain('use offset 12000');
		expect(readAttachment({ name: 'x', offset: 12_000 }, [file('x', long)], can).text.startsWith('needle')).toBe(true);
		const found = readAttachment({ name: 'x', search: 'NEEDLE' }, [file('x', long)], can).text;
		expect(found).toContain('appears 1 times');
		expect(found).toContain('needle');
		expect(readAttachment({ name: 'x', search: 'nothing' }, [file('x', long)], can).text).toContain('was not found');
	});

	it('gives a picture back only to a model that sees', () => {
		const photo = file('p.png', undefined, 'image');
		expect(readAttachment({ name: 'p.png' }, [photo], can).error).toBe(true);
		expect(readAttachment({ name: 'p.png' }, [photo], { vision: true, audio: false }).extra).toEqual([photo]);
	});

	it('joins parts that touch', () => {
		const { parts, total } = partsAround(`x needle needle ${'-'.repeat(5000)} needle`, 'needle');
		expect(total).toBe(3);
		expect(parts).toHaveLength(2);
	});
});

describe('the menus of the message box', () => {
	it('opens for "/" as the whole text and for "@" after a space', () => {
		expect(triggerAt('/su', 3)).toEqual({ kind: 'prompt', query: 'su', from: 0, to: 3 });
		expect(triggerAt('/usr/bin', 8)).toBeNull();
		expect(triggerAt('look /su', 8)).toBeNull();
		expect(triggerAt('read @re now', 8)).toEqual({ kind: 'file', query: 're', from: 5, to: 8 });
		expect(triggerAt('me@example.com', 14)).toBeNull();
	});

	it('puts the choice in its place with one space after it', () => {
		expect(replaceTrigger('read @re now', { kind: 'file', query: 're', from: 5, to: 8 }, '@README.md')).toEqual({ text: 'read @README.md now', caret: 16 });
	});

	it('finds prompts by their name and then by a word', () => {
		const server = (status: McpServer['status'], prompts: McpServer['prompts']) => ({ id: 's', name: 's', status, prompts }) as McpServer;
		const list = [server('connected', [{ name: 'code_review' }, { name: 'review' }, { name: 'x', title: 'Other' }]), server('error', [{ name: 'review2' }])];
		expect(findPrompts(list, 're').map((item) => item.prompt.name)).toEqual(['review', 'code_review']);
		expect(findPrompts(list, '').map((item) => item.prompt.name)).toHaveLength(3);
	});
});

describe('the settings of servers from other programs', () => {
	it('writes a command and its arguments as one line', () => {
		expect(joinCommand(['npx', '-y', 'D:\\My files', '', 'a"b'])).toBe('npx -y "D:\\My files" "" a\\"b');
	});

	it('reads a whole file, its inner part, or one server', () => {
		const inner = { files: { command: 'npx', args: ['-y', 'x'], env: { KEY: 'v', N: 3 }, cwd: 'D:\\' } };
		const expected = [{ name: 'files', kind: 'stdio', command: 'npx -y x', directory: 'D:\\', environment: { KEY: 'v', N: '3' } }];
		expect(readServers(JSON.stringify({ mcpServers: inner }))).toEqual(expected);
		expect(readServers(JSON.stringify({ servers: inner }))).toEqual(expected);
		expect(readServers(JSON.stringify(inner))).toEqual(expected);
		expect(readServers(JSON.stringify(inner.files))).toEqual([{ ...expected[0], name: '' }]);
		expect(readServers('{"a":{"url":"https://x/mcp","headers":{"Authorization":"Bearer z"}}}')).toEqual([{ name: 'a', kind: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer z' } }]);
		for (const bad of ['', '[]', '{}', '{"a":1}', '{"a":{"b":1}}']) expect(readServers(bad)).toBeNull();
	});
});

describe('the resources and prompts of servers', () => {
	it('names a resource by the end of its address', () => {
		expect(nameOfUri('file:///D:/Projects/My%20file.md?x=1')).toBe('My file.md');
		expect(nameOfUri('db://')).toBe('db:');
		expect(nameOfUri('https://x/%E0%A4%A')).toBe('%E0%A4%A');
	});

	it('fills the simple forms of an address template', () => {
		expect(variablesOf('db://{table}/{+where}{?limit,table}')).toEqual(['table', 'where', 'limit']);
		expect(expandTemplate('file:///{path}', { path: 'a b' })).toBe('file:///a%20b');
		expect(expandTemplate('file:///{+path}', { path: 'D:/a b' })).toBe('file:///D:/a%20b');
		expect(expandTemplate('x{?a,b}{/c}', { a: '1' })).toBe('x?a=1');
	});

	it('turns contents and prompts into text and files', () => {
		const files = filesOf([{ uri: 'a://1/x.md', text: 'hi' }, { uri: 'a://1/y.png', blob: 'AQI=', mimeType: 'image/png' }, { uri: 'a://1/z', text: ' ' }], 'name');
		expect(files.map((file) => [file.name, file.type, file.size])).toEqual([['x.md', 'text/plain', 2], ['y.png', 'image/png', 2]]);
		expect(filesOf([{ uri: 'a://1/x.md', text: 'hi' }], 'My name')[0]?.name).toBe('My name');
		const prompt = promptContent([{ role: 'user', content: { type: 'text', text: 'one' } }, { role: 'user', content: [{ type: 'text', text: 'two' }, { type: 'resource', resource: { uri: 'a://f.txt', text: 'x' } }] }], 'p');
		expect(prompt.text).toBe('one\n\ntwo');
		expect(prompt.files.map((file) => file.name)).toEqual(['f.txt']);
	});
});

describe('the title from the helper model', () => {
	it('puts the first messages in the template, once each and cut', () => {
		const prompt = titlePrompt('{{USER}}|{{ASSISTANT}}', 'has {{ASSISTANT}} in it', 'b'.repeat(5000));
		expect(prompt).toBe(`has {{ASSISTANT}} in it|${'b'.repeat(1500)}`);
		expect(titlePrompt(' ', 'x', 'y')).toContain('Write a short title');
	});

	it('asks the model of the conversation after the conversation itself, with its tools and no new tool calls', () => {
		const conversation = { model: 'm', messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }], tools: [{ type: 'function' }], stream: true, temperature: 1.5 };
		const body = ownTitleBody({ ...conversation, thinking_budget_tokens: 0, chat_template_kwargs: { enable_thinking: true, spark_message_metadata: true } }, '', 'q', 'a');
		expect(body).toMatchObject({ model: 'm', tool_choice: 'none', stream: false, max_tokens: 32, thinking_budget_tokens: 0, chat_template_kwargs: { enable_thinking: true, spark_message_metadata: true } });
		expect(body.messages).toEqual([...conversation.messages, { role: 'user', content: TITLE_FOLLOW_UP }]);
		expect(body.tools).toBe(conversation.tools);
		expect('tools' in ownTitleBody({ model: 'm', messages: [] }, '', 'q', 'a')).toBe(false);
		// A template the user wrote gets the two messages, as the helper model does.
		expect((ownTitleBody(conversation, 'T: {{USER}}', 'q', 'a').messages as { content: string }[]).at(-1)?.content).toBe('T: q');
		expect(helperTitleBody('p')).toMatchObject({ model: 'spark-edge-background', messages: [{ role: 'user', content: 'p' }] });
	});

	it('takes the title out of what a small model writes around it', () => {
		expect(cleanTitle('"A trip north"')).toBe('A trip north');
		expect(cleanTitle('<think>hm</think>\n\n**Title: A trip north.**')).not.toContain('think');
		expect(cleanTitle('Title: A trip north\nMore words')).toBe('A trip north');
		expect(cleanTitle('<think>never closed')).toBe('');
		expect(cleanTitle('x'.repeat(200))).toBe('');
	});
});
