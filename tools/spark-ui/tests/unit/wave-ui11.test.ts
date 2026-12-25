// Wave UI-11, part 1: copies of a conversation, the search inside it, the prompt library and prompts in a backup.
import { Blob as FileBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '$lib/api/client';
import { branchOf, copyOf } from '$lib/features/chat/copies';
import { FindState, messagesWith } from '$lib/features/chat/find.svelte';
import { highlight } from '$lib/features/chat/groups';
import { matchesIn } from '$lib/features/chat/search';
import { shareRows } from '$lib/features/chat/suggest';
import { importPrompts, readTransfer } from '$lib/features/chat/transfer';
import { pathTo, readingOrder } from '$lib/features/chat/tree';
import type { ChatMessage, Conversation } from '$lib/features/chat/types';
import { examplePrompts } from '$lib/features/prompts/examples';
import { filterPrompts, PromptStore, shortcutFrom, suggestPrompts } from '$lib/features/prompts/prompts.svelte';
import type { Prompt } from '$lib/features/prompts/types';
import { fillPrompt, firstVariable, partsOf, variablesOf } from '$lib/features/prompts/variables';
import { locales, translate } from '$lib/i18n';
import { LiveState } from '$lib/state/live.svelte';

afterEach(() => vi.restoreAllMocks());

function message(id: string, parent: string | null, children: string[], role: ChatMessage['role'], content = id, extra: Partial<ChatMessage> = {}): ChatMessage {
	return { id, parent, children, role, content, created_at: 1, ...extra };
}

// u1 has two answers. The first one goes on with u2, a tool and its result.
const tree = (): ChatMessage[] => [
	message('u1', null, ['a1', 'b1'], 'user'),
	message('b1', 'u1', [], 'assistant', 'the second version'),
	message('a1', 'u1', ['u2'], 'assistant', 'the first version'),
	message('u2', 'a1', ['a2'], 'user', 'more', { extra: [{ type: 'text', name: 'Version.txt', text: 'x' }] }),
	message('a2', 'u2', ['t2'], 'assistant', ''),
	message('t2', 'a2', ['a3'], 'tool', 'a version of the tool'),
	message('a3', 't2', [], 'assistant', 'the end')
];
const conversation = (extra: Partial<Conversation> = {}): Conversation => ({ id: 'source', name: 'Source', created_at: 1, updated_at: 2, pinned: true, model: 'm', settings: { reasoning: 'off' }, current: 'a3', messages: tree(), revision: 4, ...extra });

const linksHold = (messages: readonly ChatMessage[]) => {
	const ids = new Set(messages.map((item) => item.id));
	return messages.every((item) => (item.parent === null || ids.has(item.parent)) && item.children.every((child) => messages.find((other) => other.id === child)?.parent === item.id));
};

describe('copies of a conversation', () => {
	it('duplicates every version with new ids and the same links', () => {
		const source = conversation({ forked_from: 'older' });
		const copy = copyOf(source, 'Copy');
		expect(copy.messages.map((item) => item.content)).toEqual(source.messages.map((item) => item.content));
		expect(copy.messages.some((item) => source.messages.some((other) => other.id === item.id))).toBe(false);
		expect(linksHold(copy.messages)).toBe(true);
		expect(copy.messages.find((item) => item.id === copy.current)?.content).toBe('the end');
		expect(copy).toMatchObject({ name: 'Copy', model: 'm', settings: { reasoning: 'off' }, forked_from: 'older' });
		expect(copy).not.toHaveProperty('pinned');
		expect(copyOf(conversation(), 'Copy')).not.toHaveProperty('forked_from');
		// The source did not change.
		expect(source).toEqual(conversation({ forked_from: 'older' }));
	});

	it('branches with the messages up to the answer only', () => {
		const branch = branchOf(conversation(), 'a1', 'Branch');
		expect(branch.messages.map((item) => item.content)).toEqual(['u1', 'the first version']);
		expect(linksHold(branch.messages)).toBe(true);
		expect(branch.messages.at(-1)?.children).toEqual([]);
		expect(branch.current).toBe(branch.messages.at(-1)?.id);
		expect(branch.forked_from).toBe('source');
		expect(pathTo(branch.messages, branch.current)).toHaveLength(2);
	});
});

describe('the search inside a conversation', () => {
	const shalom = '\u05e9\u05dc\u05d5\u05dd';
	const pointed = '\u05e9\u05c1\u05b8\u05dc\u05d5\u05b9\u05dd';

	it('finds words without the points of Hebrew, and covers the points', () => {
		const text = `a ${pointed} b ${shalom}`;
		const found = matchesIn(text, shalom);
		expect(found.map(({ at, length }) => text.slice(at, at + length))).toEqual([pointed, shalom]);
		expect(matchesIn(text, pointed)).toEqual(found);
		expect(highlight(`${pointed}!`, shalom)).toEqual([{ text: pointed, hit: true }, { text: '!', hit: false }]);
	});

	it('ignores the case of English letters and does not overlap', () => {
		expect(matchesIn('AAAa', 'aa')).toEqual([{ at: 0, length: 2 }, { at: 2, length: 2 }]);
		expect(matchesIn('abc', '  ')).toEqual([]);
		// Letters outside the basic plane keep their places.
		expect(matchesIn('\u{1F600} Yes', 'yes')).toEqual([{ at: 3, length: 3 }]);
	});

	it('lists each message once in reading order, one version after the other', () => {
		expect(readingOrder(tree()).map((item) => item.id)).toEqual(['u1', 'a1', 'u2', 'a2', 't2', 'a3', 'b1']);
		expect(messagesWith(tree(), 'VERSION')).toEqual(['a1', 'u2', 't2', 'b1']);
		expect(messagesWith([message('s', null, [], 'system', 'version')], 'version')).toEqual([]);
		expect(messagesWith(tree(), ' ')).toEqual([]);
	});

	it('does not run forever on links that make a circle', () => {
		expect(readingOrder([message('a', null, ['b'], 'user'), message('b', 'a', ['a'], 'assistant')]).map((item) => item.id)).toEqual(['a', 'b']);
	});

	it('keeps the place, and forgets it when it closes', () => {
		const find = new FindState();
		find.open('c', ' words ', 'm1');
		expect([find.conversation, find.query, find.message]).toEqual(['c', 'words', 'm1']);
		const { moves, opens } = find;
		find.show('m2');
		expect(find.moves).toBe(moves + 1);
		expect(find.opens).toBe(opens);
		find.close();
		expect(find.query).toBe('');
	});
});

const prompt = (id: string, extra: Partial<Prompt> = {}): Prompt => ({ id, name: `Name ${id}`, shortcut: id, kind: 'writing', text: `Text ${id}`, example: false, created_at: 1, revision: 1, ...extra });

describe('prompts', () => {
	it('finds, fills and shows the variables of a text', () => {
		const text = 'Translate {{ the text }} to {{language}}. Keep {{language}} simple, and {this} too.';
		expect(variablesOf(text)).toEqual(['the text', 'language']);
		expect(fillPrompt(text, { language: ' Hebrew ', 'the text': '' })).toBe('Translate {{ the text }} to Hebrew. Keep Hebrew simple, and {this} too.');
		// A value with braces or a dollar sign goes in as it is.
		expect(fillPrompt('{{a}} {{b}}', { a: '{{b}}', b: '$&' })).toBe('{{b}} $&');
		expect(firstVariable('To {{x}} and {{y}}')).toEqual({ from: 3, to: 8 });
		expect(firstVariable('none')).toBeNull();
		expect(partsOf('a {{b}}').map((part) => part.variable)).toEqual([false, true]);
	});

	it('makes one word of a shortcut', () => {
		expect(shortcutFrom('/sum up', 'x')).toBe('sum-up');
		expect(shortcutFrom(' ', 'Reply to a customer')).toBe('Reply');
		expect(shortcutFrom('/', '')).toBe('');
	});

	it('offers the shortcuts that start with the letters, and then words of the name', () => {
		const list = [prompt('mail'), prompt('fix', { name: 'Make it better' }), prompt('other', { name: 'Something' })];
		expect(suggestPrompts(list, 'MA').map((item) => item.id)).toEqual(['mail', 'fix']);
		expect(suggestPrompts(list, '')).toHaveLength(3);
		expect(filterPrompts([prompt('a', { example: true }), prompt('b', { kind: 'code' })], 'mine', '').map((item) => item.id)).toEqual(['b']);
		expect(filterPrompts(list, 'writing', 'text FIX').map((item) => item.id)).toEqual(['fix']);
	});

	it('keeps rows for the prompts of servers', () => {
		expect(shareRows([1, 2, 3, 4, 5, 6], [], 5)).toEqual({ own: [1, 2, 3, 4, 5], server: [] });
		expect(shareRows([1, 2, 3, 4, 5, 6], ['a', 'b', 'c'], 5)).toEqual({ own: [1, 2, 3], server: ['a', 'b'] });
		expect(shareRows([1], ['a', 'b', 'c', 'd', 'e'], 5)).toEqual({ own: [1], server: ['a', 'b', 'c', 'd'] });
	});

	it('has six examples in each language, with shortcuts of one word that differ', () => {
		for (const locale of locales) {
			const examples = examplePrompts((key) => translate(locale, key));
			expect(examples).toHaveLength(6);
			expect(new Set(examples.map((item) => item.shortcut)).size).toBe(6);
			for (const item of examples) expect(item.shortcut).toMatch(/^[^\s/]+$/);
		}
	});

	it('adds the examples once, and reads again only after a change', async () => {
		const live = new LiveState();
		const examples = [prompt('one', { example: true })];
		const get = vi.spyOn(api, 'getPrompts').mockResolvedValueOnce({ prompts: [], revision: 1, examples: true }).mockResolvedValue({ prompts: examples, revision: 2, examples: false });
		const add = vi.spyOn(api, 'addExamplePrompts').mockResolvedValue({ prompts: examples, revision: 2, examples: false });
		const store = new PromptStore(live, () => examples);
		await Promise.all([store.load(), store.load()]);
		expect(get).toHaveBeenCalledTimes(1);
		expect(add).toHaveBeenCalledTimes(1);
		live.apply('prompts', { revision: 2 });
		await store.load();
		expect(get).toHaveBeenCalledTimes(1);
		live.apply('prompts', { revision: 3 });
		await store.load();
		expect(get).toHaveBeenCalledTimes(2);
		expect(store.takenBy('ONE')?.id).toBe('one');
		expect(store.takenBy('one', 'one')).toBeUndefined();
	});

	it('says why the library could not be read, and reads it at the next time', async () => {
		vi.spyOn(api, 'getPrompts').mockRejectedValueOnce(new ApiError(500, 'disk')).mockResolvedValue({ prompts: [], revision: 1, examples: false });
		const store = new PromptStore(new LiveState(), () => []);
		await store.load();
		expect([store.loaded, store.error]).toEqual([false, 'disk']);
		await store.load();
		expect([store.loaded, store.error]).toEqual([true, '']);
	});
});

describe('prompts in a backup', () => {
	// The Blob of the test page has no stream.
	const file = (text: string) => new FileBlob([text]) as unknown as Blob;
	const lines = (...items: unknown[]) => file(items.map((item) => JSON.stringify(item)).join('\n'));

	it('reads them next to the conversations, and leaves out broken ones', async () => {
		const found = await readTransfer(lines({ type: 'spark-edge-conversations', version: 1 }, { type: 'prompt', prompt: prompt('p') }, { type: 'prompt', prompt: { id: 'broken' } }, { type: 'conversation', conversation: { id: 'c', name: 'n', messages: [] } }));
		expect(found.prompts.map((item) => item.id)).toEqual(['p']);
		expect(found.items).toHaveLength(1);
		expect(await readTransfer(file('other'))).toEqual({ items: [], prompts: [], projects: [], sampling: [] });
	});

	it('leaves the prompts that are already there', async () => {
		vi.spyOn(api, 'createPrompt').mockResolvedValueOnce(prompt('a')).mockRejectedValueOnce(new ApiError(409, 'there')).mockRejectedValueOnce(new ApiError(422, 'shortcut')).mockRejectedValueOnce(new ApiError(500, 'disk'));
		expect(await importPrompts([prompt('a'), prompt('b'), prompt('c'), prompt('d')])).toEqual({ done: 1, skipped: 2, failed: 1 });
	});
});
