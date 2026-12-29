import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countOldMessages, mapConversation, placeFiles, type OldMessage } from '$lib/features/chat/import';
import { hasMath, renderMarkdown } from '$lib/features/chat/markdown';
import { buildPreEncode, buildRequest, parseCustom, stopStrings } from '$lib/features/chat/request';
import { readReasoningCapabilities, reasoningRequest } from '$lib/features/chat/reasoning';
import { chatDefaults, effectiveSettings, importOldSettings, readSettings } from '$lib/features/chat/settings';
import { mergeToolCalls, readChat, readSse, type StreamEvent } from '$lib/features/chat/stream';
import { appendMessage, leafOf, pathTo, siblingsOf, switchVersion, titleFrom } from '$lib/features/chat/tree';
import type { ChatMessage } from '$lib/features/chat/types';

async function* from(chunks: string[]): AsyncGenerator<string> {
	for (const chunk of chunks) yield chunk;
}

async function events(chunks: string[]): Promise<StreamEvent[]> {
	const result: StreamEvent[] = [];
	for await (const event of readChat(readSse(from(chunks)))) result.push(event);
	return result;
}

function message(id: string, parent: string | null, role: ChatMessage['role'], content = id, children: string[] = []): ChatMessage {
	return { id, parent, children, role, content, created_at: 1 };
}

describe('reading a streamed answer', () => {
	it('joins events cut anywhere, with \\n or \\r\\n line ends', async () => {
		const chunk = (delta: object) => `data: ${JSON.stringify({ id: 'c1', model: 'm', choices: [{ delta }] })}`;
		const text = `${chunk({ reasoning_content: 'think' })}\r\n\r\n${chunk({ content: 'שלום' })}\n\n: ping\n\n${chunk({ content: ' עולם' })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], timings: { predicted_per_second: 12.5 } })}\n\ndata: [DONE]\n\n`;
		const pieces = [text.slice(0, 7), text.slice(7, 50), text.slice(50, 51), text.slice(51)];
		const result = await events(pieces);
		expect(result[0]).toEqual({ type: 'meta', id: 'c1', model: 'm' });
		const deltas = result.filter((event) => event.type === 'delta');
		expect(deltas.map((event) => (event.type === 'delta' ? event.reasoning + event.content : ''))).toEqual(['think', 'שלום', ' עולם']);
		expect(result.at(-1)).toEqual({ type: 'done', finishReason: 'stop', timings: { predicted_per_second: 12.5 }, usage: undefined });
	});

	it('reports how much of the question was read', async () => {
		const result = await events([`data: ${JSON.stringify({ choices: [], prompt_progress: { total: 100, cache: 20, processed: 60 } })}\n\n`]);
		expect(result[0]).toEqual({ type: 'progress', total: 100, cache: 20, processed: 60 });
	});

	it('stops on an error event with the Spark Edge code', async () => {
		const result = await events([`data: ${JSON.stringify({ choices: [{ delta: { content: 'a' } }] })}\n\n`, `event: error\ndata: ${JSON.stringify({ error: { message: 'nope', spark_edge_code: 'SE-ENGINE-ERROR' } })}\n\n`]);
		expect(result.at(-1)).toEqual({ type: 'error', message: 'nope', code: 'SE-ENGINE-ERROR' });
		expect(result.some((event) => event.type === 'done')).toBe(false);
	});

	it('ends with done when the stream closes without [DONE]', async () => {
		const result = await events([`data: ${JSON.stringify({ choices: [{ delta: { content: 'x' } }] })}`]);
		expect(result.map((event) => event.type)).toEqual(['delta', 'done']);
	});

	it('joins tool call pieces by index', () => {
		const first = mergeToolCalls([], [{ index: 0, id: 'a', function: { name: 'get_', arguments: '{"x"' } }]);
		const joined = mergeToolCalls(first, [{ index: 0, function: { name: 'time', arguments: ':1}' } }, { index: 1, function: { name: 'b' } }]);
		expect(joined).toEqual([
			{ index: 0, id: 'a', function: { name: 'get_time', arguments: '{"x":1}' } },
			{ index: 1, function: { name: 'b', arguments: '' } }
		]);
		expect(first[0]?.function?.name).toBe('get_');
	});
});

describe('the message tree', () => {
	const messages = [message('u1', null, 'user', 'q', ['a1', 'a2']), message('a1', 'u1', 'assistant'), message('a2', 'u1', 'assistant', 'a2', ['u2']), message('u2', 'a2', 'user')];

	it('walks from the first message to a leaf', () => {
		expect(pathTo(messages, 'u2').map((item) => item.id)).toEqual(['u1', 'a2', 'u2']);
		expect(pathTo(messages, null)).toEqual([]);
		expect(pathTo([...messages, message('x', 'x', 'user')], 'x').map((item) => item.id)).toEqual(['x']);
	});

	it('finds the newest leaf and the versions of a message', () => {
		expect(leafOf(messages, 'u1')).toBe('u2');
		expect(siblingsOf(messages, 'a1')).toEqual(['a1', 'a2']);
		expect(siblingsOf(messages, 'u1')).toEqual(['u1']);
		expect(switchVersion(messages, 'a2', -1)).toBe('a1');
		expect(switchVersion(messages, 'a1', 1)).toBe('u2');
		expect(switchVersion(messages, 'a1', -1)).toBeNull();
	});

	it('adds a message under its parent without changing the old list', () => {
		const next = appendMessage(messages, message('a3', 'u1', 'assistant'));
		expect(next.find((item) => item.id === 'u1')?.children).toEqual(['a1', 'a2', 'a3']);
		expect(messages[0]?.children).toEqual(['a1', 'a2']);
	});

	it('makes a title from the first line', () => {
		expect(titleFrom('\n  # איך מריצים את Qwen4?\nעוד שורה')).toBe('איך מריצים את Qwen4?');
		const long = titleFrom('word '.repeat(30));
		expect(long.length).toBeLessThanOrEqual(63);
		expect(long.endsWith('...')).toBe(true);
	});
});

describe('chat settings', () => {
	it('keeps only known values of the right type', () => {
		const settings = readSettings({ temperature: 0.5, top_k: 'x', stats: 'short', sendKey: 'space', unknown: 1, showThinking: false, thinkingView: 'timeline', thinkingHebrew: 'no' });
		expect(settings.temperature).toBe(0.5);
		expect(settings.top_k).toBeNull();
		expect(settings.stats).toBe('short');
		expect(settings.sendKey).toBe('enter');
		expect(settings.thinkingView).toBe('timeline');
		expect(settings.thinkingHebrew).toBe(true);
		expect(readSettings({ thinkingView: 'other' }).thinkingView).toBe('line');
		// The setting of the versions before it.
		expect('showThinking' in settings).toBe(false);
		expect('unknown' in settings).toBe(false);
	});

	it('lets a conversation change only its own settings', () => {
		const settings = effectiveSettings({ ...chatDefaults, systemPrompt: 'base' }, { max_tokens: 90, sendKey: 'ctrl-enter', systemPrompt: 'own' });
		expect(settings.max_tokens).toBe(90);
		expect(settings.systemPrompt).toBe('own');
		expect(settings.sendKey).toBe('enter');
	});

	it('imports the settings of the old UI', () => {
		const imported = importOldSettings({ systemMessage: 'Answer in Hebrew', temperature: '0.6', top_k: '', sendOnEnter: false, showMessageStats: false, disableAutoScroll: true, pdfAsImage: true, renderUserContentAsMarkdown: false, apiKey: 'secret', customJson: '{"seed":1}' });
		expect(imported).toEqual({ systemPrompt: 'Answer in Hebrew', temperature: 0.6, pdfAsImage: true, customJson: '{"seed":1}', sendKey: 'ctrl-enter', stats: 'hidden', autoScroll: false });
		expect(chatDefaults.fullHeight).toBe(false);
		expect(readSettings({ fullHeight: true }).fullHeight).toBe(true);
		expect(importOldSettings({ fullHeightCodeBlocks: false })).toEqual({});
	});
});

describe('the request to the engine', () => {
	const read = async (id: string) => `data:image/png;base64,${id}`;
	const path = [
		{ ...message('u1', null, 'user', 'מה בתמונה?'), extra: [{ type: 'text' as const, name: 'a.txt', text: 'abc' }, { type: 'image' as const, name: 'p.png', attachment: 'IMG' }, { type: 'pdf' as const, name: 'd.pdf', text: 'pdf text' }] },
		{ ...message('a1', 'u1', 'assistant', 'answer'), reasoning: 'because' },
		message('u2', 'a1', 'user', 'next')
	];

	it('sends attachments as content parts in the order of the old UI', async () => {
		const body = await buildRequest(path, { ...chatDefaults, systemPrompt: 'be brief' }, { model: 'm', vision: true }, read);
		const messages = body.messages as { role: string; content: unknown; reasoning_content?: string }[];
		expect(messages[0]).toEqual({ role: 'system', content: 'be brief' });
		expect(messages[1]?.content).toEqual([
			{ type: 'text', text: '\n\n--- File: a.txt ---\nabc' },
			{ type: 'image_url', image_url: { url: 'data:image/png;base64,IMG' } },
			{ type: 'text', text: 'מה בתמונה?' },
			{ type: 'text', text: '\n\n--- PDF File: d.pdf ---\npdf text' }
		]);
		expect(messages[2]).toEqual({ role: 'assistant', content: 'answer', reasoning_content: 'because' });
		expect(body).toMatchObject({ stream: true, model: 'm', reasoning_format: 'auto', reasoning_control: true, return_progress: true });
		expect('temperature' in body).toBe(false);
		expect('chat_template_kwargs' in body).toBe(false);
	});

	it('shows Markdown in user messages and in thinking, and sends the earlier thinking, by default (wave UI-8.1)', () => {
		expect(chatDefaults.userMarkdown).toBe(true);
		expect(chatDefaults.thinkingMarkdown).toBe(true);
		expect(chatDefaults.excludeReasoning).toBe(false);
	});

	it('drops images for a model without vision, and thinking when asked', async () => {
		const body = await buildRequest(path, { ...chatDefaults, excludeReasoning: true, reasoning: 'off' }, { model: 'm', vision: false, reasoning: reasoningRequest({ ...chatDefaults, reasoning: 'off' }, readReasoningCapabilities({ supports_thinking_toggle: true })) }, read);
		const messages = body.messages as { content: unknown; reasoning_content?: string }[];
		expect(JSON.stringify(messages[0]?.content)).not.toContain('image_url');
		expect(messages[1]?.reasoning_content).toBeUndefined();
		expect(body.chat_template_kwargs).toEqual({ enable_thinking: false });
		expect('reasoning_effort' in body).toBe(false);
	});

	it('sends the thinking depth, the chosen sampling values and the extra JSON last', async () => {
		const body = await buildRequest(path, { ...chatDefaults, reasoning: 'high', temperature: 0.3, max_tokens: 0, samplers: 'top_k; temperature', customJson: '{"seed": 42, "temperature": 0.1}', rawOutput: true }, { model: 'm', vision: true, continueLast: true, reasoning: reasoningRequest({ ...chatDefaults, reasoning: 'high' }, readReasoningCapabilities({ supports_thinking: true })) }, read);
		expect(body).toMatchObject({ chat_template_kwargs: { enable_thinking: true }, thinking_budget_tokens: 8192, temperature: 0.1, seed: 42, max_tokens: -1, samplers: ['top_k', 'temperature'], reasoning_format: 'none', continue_final_message: true, add_generation_prompt: false });
	});

	it('sends every sampling setting under the name the engine knows, also a zero, and nothing that is not set', async () => {
		// One different value for each setting, so a mix-up of two names fails.
		const values = { temperature: 0, top_p: 0.91, top_k: 31, min_p: 0.07, repeat_penalty: 1.1, presence_penalty: 0.2, frequency_penalty: 0.3, repeat_last_n: 65, dry_multiplier: 0.8, dry_base: 1.76, dry_allowed_length: 3, dry_penalty_last_n: 128, xtc_probability: 0.5, xtc_threshold: 0.12, dynatemp_range: 0.4, dynatemp_exponent: 1.5 };
		const body = await buildRequest(path, { ...chatDefaults, ...values, typ_p: 0.93, backend_sampling: true }, { model: 'm', vision: true }, read);
		expect(body).toMatchObject({ ...values, typical_p: 0.93, backend_sampling: true });
		// The names are the ones in the list of request fields of the engine; an unknown name is ignored there without a word.
		const schema = readFileSync('../server/server-schema.cpp', 'utf8');
		for (const name of [...Object.keys(values), 'typical_p', 'backend_sampling', 'max_tokens', 'reasoning_control', 'return_progress']) expect(schema.includes(`"${name}"`), name).toBe(true);
		const plain = await buildRequest(path, chatDefaults, { model: 'm', vision: true }, read);
		for (const name of [...Object.keys(values), 'typical_p', 'max_tokens', 'samplers', 'backend_sampling']) expect(name in plain, name).toBe(false);
	});

	it('sends the seed, the stop strings and the JSON schema, and a schema leaves the tools out (8.3.11)', async () => {
		const tools = [{ type: 'function' as const, function: { name: 'current_time', description: 'Time', parameters: { type: 'object' } } }];
		const body = await buildRequest(path, { ...chatDefaults, seed: 0, stop: 'END\r\n\n  \n### ', json_schema: '{"type": "object"}' }, { model: 'm', vision: true, tools }, read);
		expect(body).toMatchObject({ seed: 0, stop: ['END', '### '], json_schema: { type: 'object' } });
		expect('tools' in body).toBe(false);
		const schema = readFileSync('../server/server-schema.cpp', 'utf8');
		for (const name of ['seed', 'stop', 'json_schema']) expect(schema.includes(`"${name}"`), name).toBe(true);
		const plain = await buildRequest(path, { ...chatDefaults, json_schema: '{bad' }, { model: 'm', vision: true, tools }, read);
		for (const name of ['seed', 'stop', 'json_schema']) expect(name in plain, name).toBe(false);
		expect(plain.tools).toHaveLength(1);
		expect(stopStrings('')).toEqual([]);
		// A conversation keeps its own stop strings and schema, and the seed comes with its sampling values.
		expect(effectiveSettings(chatDefaults, { stop: 'x', json_schema: '{}' }, { seed: 7 })).toMatchObject({ seed: 7, stop: 'x', json_schema: '{}' });
	});

	it('reads the cache ahead without writing', async () => {
		const body = await buildPreEncode(path, chatDefaults, { model: 'm', vision: true }, read);
		expect(body).toMatchObject({ model: 'm', n_predict: 0, stream: false });
		expect(parseCustom('[1]')).toBeNull();
		expect(parseCustom('{bad')).toBeNull();
	});
});

describe('importing the old conversations', () => {
	const old: OldMessage[] = [
		{ id: 'root', convId: 'c', type: 'root', role: 'system', content: '', parent: null, children: ['u1'] },
		{ id: 'u1', convId: 'c', type: 'text', role: 'user', content: 'שאלה', parent: 'root', children: ['a1'], timestamp: 10, extra: [{ type: 'IMAGE', name: 'p.png', base64Url: 'data:image/jpeg;base64,AAA' }, { type: 'TEXT', name: 't.txt', content: 'abc' }, { type: 'PDF', name: 'd.pdf', base64Data: 'UERG', content: 'pdf', processedAsImages: true, images: ['data:image/png;base64,P1', 'data:image/png;base64,P2'] }] },
		{ id: 'a1', convId: 'c', type: 'text', role: 'assistant', content: 'תשובה', parent: 'u1', children: [], timestamp: 20, reasoningContent: 'why', model: 'qwen', timings: { predicted_n: 5 }, toolCalls: '[{"id":"t","function":{"name":"x"}}]' }
	];

	it('keeps the tree, the thinking and the files, without the hidden root', () => {
		const { conversation, files } = mapConversation({ id: 'c', name: 'ישנה', lastModified: 30, currNode: 'a1', pinned: true, thinkingEnabled: true, reasoningEffort: 'low' }, old);
		expect(conversation.messages.map((item) => item.id)).toEqual(['u1', 'a1']);
		expect(conversation.messages[0]?.parent).toBeNull();
		expect(conversation).toMatchObject({ id: 'c', name: 'ישנה', created_at: 10, updated_at: 30, pinned: true, current: 'a1', model: 'qwen', settings: { reasoning: 'low' } });
		expect(conversation.messages[1]).toMatchObject({ reasoning: 'why', timings: { predicted_n: 5 }, tool_calls: [{ id: 't', function: { name: 'x' } }] });
		expect(files.map((file) => [file.name, file.mime, file.page])).toEqual([
			['p.png', 'image/jpeg', undefined],
			['d.pdf', 'application/pdf', undefined],
			['d.pdf 1', 'image/png', 0],
			['d.pdf 2', 'image/png', 1]
		]);
		placeFiles(conversation, files, ['F1', 'F2', 'F3', 'F4']);
		expect(conversation.messages[0]?.extra).toEqual([
			{ type: 'image', name: 'p.png', size: undefined, mime: 'image/jpeg', attachment: 'F1' },
			{ type: 'text', name: 't.txt', size: undefined, text: 'abc' },
			{ type: 'pdf', name: 'd.pdf', size: undefined, mime: 'application/pdf', text: 'pdf', pages: ['F3', 'F4'], attachment: 'F2' }
		]);
		expect(countOldMessages(old)).toBe(2);
	});

	it('picks the newest leaf when the old current message is gone', () => {
		const { conversation } = mapConversation({ id: 'c', currNode: 'missing', thinkingEnabled: false }, old);
		expect(conversation.current).toBe('a1');
		expect(conversation.settings).toEqual({ reasoning: 'off' });
	});
});

describe('Markdown', () => {
	const labels = { copy: 'העתקה', preview: 'תצוגה', code: 'קוד', enlarge: 'פתיחה בגדול', diagram: 'תרשים', diagramWait: 'התרשים בהכנה', fold: 'כיווץ' };

	it('colors PowerShell too, shows an unknown language as plain text, and puts icons only in its own buttons', async () => {
		const shell = await renderMarkdown('```powershell\nGet-ChildItem -Path C: # list\n```', labels);
		expect(shell).toContain('hljs-comment');
		expect(shell).toMatch(/<button[^>]*data-copy=""><svg class="i"/);
		const unknown = await renderMarkdown('```nosuchlanguage\nplain <b>\n```', labels);
		expect(unknown).toContain('plain &lt;b');
		expect(unknown).not.toContain('hljs-');
		const fake = await renderMarkdown('<button data-copy="">text</button>', labels);
		expect(fake).not.toContain('<svg');
	});

	it('wraps code in a block with its language and a copy button', async () => {
		const html = await renderMarkdown('```python\nprint(1)\n```', labels);
		expect(html).toContain('class="codeblock"');
		expect(html).toContain('<span>python</span>');
		expect(html).toContain('data-copy=""');
		expect(html).toContain('hljs');
		// The button that limits a long block; the message sets its state when it shows the block.
		expect(html).toMatch(/<button[^>]*data-fold=""[^>]*aria-label="כיווץ"[^>]*aria-expanded="true"[^>]*><svg/);
		expect(await renderMarkdown('```mermaid\ngraph TD; A-->B\n```', labels)).not.toContain('data-fold');
	});

	it('offers a preview for HTML and draws Mermaid later (wave UI-8.3)', async () => {
		const page = await renderMarkdown('```html\n<b>x</b>\n```', labels);
		expect(page).toContain('data-page="html"');
		expect(page).toMatch(/<button[^>]*data-view=""[^>]*value="preview"[^>]*aria-pressed="false"/);
		expect(page).toMatch(/<button[^>]*data-view=""[^>]*value="code"[^>]*aria-pressed="true"/);
		expect(page).toMatch(/<button[^>]*data-enlarge=""><svg class="i"/);
		expect(await renderMarkdown('```python\nx\n```', labels)).not.toContain('data-view');
		const diagram = await renderMarkdown('```mermaid\ngraph TD; A-->B\n```', labels);
		expect(diagram).toContain('mermaid-block');
		expect(diagram).toContain('<p class="diagram-wait" dir="auto">התרשים בהכנה</p>');
		expect(diagram).toMatch(/<pre><code[^>]*>graph TD; A--&gt;B/);
	});

	it('gives each block its own direction, so English runs left to right in a Hebrew window (wave UI-8)', async () => {
		const html = await renderMarkdown('# Title\n\nText\n\n- one\n\n> quote\n\n| a | b |\n| - | - |\n| 1 | 2 |', labels);
		for (const tag of ['h1', 'p', 'th', 'td']) expect(html, tag).toMatch(new RegExp(`<${tag} dir="auto"`));
		for (const tag of ['blockquote', 'table']) expect(html, tag).toMatch(new RegExp(`<${tag} dir="ltr"`));
		expect(await renderMarkdown('```js\nlet a;\n```', labels)).toContain('class="codeblock" dir="ltr"');
	});

	it('gives a table and a quote the direction of their words, so a Hebrew table starts on the right (wave UI-14)', async () => {
		const [size, model] = [String.fromCodePoint(0x5d2, 0x5d5, 0x5d3, 0x5dc), String.fromCodePoint(0x5de, 0x5d5, 0x5d3, 0x5dc)];
		const table = (rows: string[][]) => renderMarkdown([rows[0]!, rows[0]!.map(() => '-'), ...rows.slice(1)].map((row) => `| ${row.join(' | ')} |`).join('\n'), labels);
		expect(await table([[model, size], ['Qwen3 30B A3B', '17 GB'], ['Gemma 3 12B Instruct', '8 GB']])).toContain('<table dir="rtl"');
		expect(await table([['RAM', `${size} ${size}`], ['a', 'b']])).toContain('<table dir="rtl"');
		expect(await table([['Model', 'Size'], ['Qwen3', `17 ${size}`]])).toContain('<table dir="ltr"');
		expect(await table([['1', '2'], ['3', '4']])).toContain('<table dir="auto"');
		expect(await renderMarkdown(`> ${size} ${model}`, labels)).toContain('<blockquote dir="rtl"');
	});

	it('gives a list and its items one direction, so the bullets stay on the side of the text', async () => {
		expect(await renderMarkdown('- one\n- two', labels)).toContain('<ul dir="ltr"');
		const hebrew = String.fromCodePoint(0x5e9, 0x5dc, 0x5d5, 0x5dd);
		expect(await renderMarkdown(`- **${hebrew}** one\n- two`, labels)).toContain('<ul dir="rtl"');
		expect(await renderMarkdown(`3. "${hebrew}"`, labels)).toMatch(/<ol [^>]*dir="rtl"/);
		expect(await renderMarkdown('- 12\n- 13', labels)).toContain('<ul dir="auto"');
		// An English name at the start does not turn a Hebrew list around, and no item has a direction of its own.
		const mixed = await renderMarkdown(`- Qwen ${hebrew} ${hebrew}\n\n- ${hebrew}`, labels);
		expect(mixed).toContain('<ul dir="rtl"');
		expect(mixed).not.toMatch(/<(li|p) [^>]*dir=/);
	});

	it('shows raw HTML only as text and opens Markdown links outside', async () => {
		const html = await renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[site](https://example.com) <b>x</b>', labels);
		expect(html).not.toContain('<script');
		expect(html).not.toContain('<img');
		expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(html).toContain('target="_blank"');
		expect(html).toContain('rel="noopener noreferrer"');
	});

	it('turns <br> into a new line, also in a table cell, and keeps other tags as text', async () => {
		const html = await renderMarkdown('| a | b |\n| - | - |\n| one<br>two | x<BR/>y<br />z |\n\nline<br>next <u>u</u>', labels);
		const content = new DOMParser().parseFromString(html, 'text/html');
		const cells = [...content.querySelectorAll('td')];
		expect(cells.map((cell) => cell.querySelectorAll('br').length)).toEqual([1, 2]);
		expect(cells.map((cell) => cell.textContent)).toEqual(['onetwo', 'xyz']);
		expect(content.querySelector('p')?.querySelectorAll('br')).toHaveLength(1);
		expect(html).not.toContain('&lt;br');
		expect(html).toContain('&lt;u&gt;u&lt;/u&gt;');
	});

	it('loads math only when the text has math', async () => {
		expect(hasMath('costs $5 and $6')).toBe(false);
		expect(hasMath('area $x^2$ here')).toBe(true);
		expect(hasMath('$$\\frac{1}{2}$$')).toBe(true);
		expect(await renderMarkdown('$x^2$', labels)).toContain('katex');
	});

	it('keeps math-like escapes in literal HTML and quoted code', async () => {
		const html = await renderMarkdown('<path d="\\boxed{X}"/>\n\n> ```text\n> \\(z\\)\n> ```\n\n\\(x\\)', labels);
		const content = new DOMParser().parseFromString(html, 'text/html');
		expect(content.querySelector('.literal-html')?.textContent).toBe('<path d="\\boxed{X}"/>');
		expect(content.querySelector('blockquote code')?.textContent).toBe('\\(z\\)\n');
		expect(content.querySelector('.codeblock')?.hasAttribute('data-open')).toBe(false);
		expect(content.querySelector('.katex')).not.toBeNull();
	});

	it('resolves links and footnotes across paragraphs', async () => {
		const html = await renderMarkdown('**Emphasis** and [a link][ref].[^note]\n\n[ref]: /reference\n\n[^note]: A note.', labels);
		expect(html).toContain('<strong>Emphasis</strong>');
		expect(html).toContain('href="/reference"');
		expect(html).toContain('A note.');
	});
});
