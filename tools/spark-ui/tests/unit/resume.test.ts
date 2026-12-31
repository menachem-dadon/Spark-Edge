// The answer that was writing when the window loaded again: one part of the app reads it, whatever comes first, and it is saved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '$lib/api/client';
import type { Conversation } from '$lib/features/chat/types';
import { ChatStore } from '$lib/features/chat/chat.svelte';
import * as engine from '$lib/features/chat/engine';
import type { ToolsStore } from '$lib/features/tools/tools.svelte';
import { LiveState } from '$lib/state/live.svelte';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const WORDS = ['One ', 'answer, ', 'one ', 'time.'];
const whole = WORDS.join('');
// How long each request takes, by its turn, or what it waits for. The last one goes on for the requests after it.
let times: { lookup: (number | Promise<void>)[]; read: number[] };
// Which requests of the lock find it free, and what the browser waits for before it says so.
let free: boolean[];
let locked: Promise<void>;
let replays = 0;
let saved: Conversation[];

const stored = (): Conversation =>
	({
		id: 'c1',
		name: 'Talk',
		model: 'm',
		settings: {},
		revision: 1,
		current: 'a2',
		messages: [
			{ id: 'u1', parent: null, children: ['a1'], role: 'user', content: 'Hello', created_at: 1 },
			{ id: 'a1', parent: 'u1', children: ['u2'], role: 'assistant', content: 'Hi', created_at: 2, finish: 'stop' },
			{ id: 'u2', parent: 'a1', children: ['a2'], role: 'user', content: 'Again', created_at: 3 },
			{ id: 'a2', parent: 'u2', children: [], role: 'assistant', content: '', model: 'm', created_at: 4 }
		]
	}) as unknown as Conversation;

const nth = <T>(list: T[]) => (list.length > 1 ? list.shift()! : list[0]!);
const later = (turn: number | Promise<void>) => (typeof turn === 'number' ? wait(turn) : turn);

// The whole answer from its start, piece by piece, as the engine gives it to each reader.
function replay(): Response {
	replays += 1;
	const text = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			for (const content of WORDS) {
				await wait(15);
				controller.enqueue(text.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`));
			}
			controller.enqueue(text.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`));
			controller.close();
		}
	});
	return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

beforeEach(() => {
	localStorage.clear();
	replays = 0;
	locked = Promise.resolve();
	saved = [];
	vi.stubGlobal('fetch', async (url: string) => {
		if (url.startsWith('/v1/streams/lookup')) {
			await later(nth(times.lookup));
			return new Response(JSON.stringify([{ conversation_id: 'c1' }]), { status: 200 });
		}
		return url.startsWith('/v1/stream?') ? replay() : new Response('{}', { status: 404 });
	});
	vi.stubGlobal('navigator', {
		...globalThis.navigator,
		locks: {
			request: async (_: string, __: unknown, run: (lock: object | null) => unknown) => {
				await locked;
				return run((free.length > 1 ? free.shift() : free[0]) ? {} : null);
			}
		}
	});
	vi.spyOn(api, 'getConversation').mockImplementation(async () => {
		await wait(nth(times.read));
		return structuredClone(stored());
	});
	vi.spyOn(api, 'saveConversation').mockImplementation(async (_, conversation, revision) => {
		saved.push(structuredClone(conversation) as Conversation);
		return { ...conversation, revision: revision + 1 } as never;
	});
	engine.rememberAnswer({ conversation: 'c1', message: 'a2', model: 'm', started: Date.now() });
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const answerOf = (conversation: Conversation | null | undefined) => conversation?.messages.find((message) => message.id === 'a2')?.content;

// Waits for the result and not for a fixed time, because a busy computer needs longer. Then a moment more, for what must not come.
async function settled(check: () => void) {
	await vi.waitFor(check, { timeout: 15_000, interval: 20 });
	await wait(150);
	check();
}

async function reopened(ms = 0) {
	const state = new LiveState();
	const chat = new ChatStore(state, { settings: { behavior: { max_rounds: 0 } } } as unknown as ToolsStore);
	vi.spyOn(chat, 'refresh').mockResolvedValue();
	void chat.resume();
	await chat.open('c1');
	await wait(ms);
	return chat;
}

describe('an answer that was writing when the window loaded again', { timeout: 30_000 }, () => {
	it('has its text once and is saved, also when the closed window still held it', async () => {
		times = { lookup: [0, 40], read: [30] };
		free = [false, true];
		const chat = await reopened();
		await settled(() => {
			expect(answerOf(chat.current)).toBe(whole);
			expect(answerOf(saved.at(-1))).toBe(whole);
			expect(engine.pendingAnswers()).toEqual([]);
		});
	});

	it('is written in the conversation that shows, also when both parts read it at the same moment', async () => {
		times = { lookup: [0], read: [60, 20] };
		free = [true];
		const chat = await reopened();
		await settled(() => {
			expect(answerOf(chat.current)).toBe(whole);
			expect(answerOf(saved.at(-1))).toBe(whole);
		});
		expect(replays).toBe(1);
	});

	it('has its text once when the start of the window asks while the open conversation waits for the lock', async () => {
		const start = Promise.withResolvers<void>();
		const lock = Promise.withResolvers<void>();
		times = { lookup: [start.promise, 0], read: [0] };
		free = [true];
		locked = lock.promise;
		const chat = await reopened(60);
		start.resolve();
		await wait(35);
		lock.resolve();
		await settled(() => {
			expect(answerOf(chat.current)).toBe(whole);
			expect(answerOf(saved.at(-1))).toBe(whole);
		});
		expect(replays).toBe(1);
	});

	it('is only read while another window writes it', async () => {
		times = { lookup: [0], read: [10] };
		free = [false];
		const chat = await reopened();
		await settled(() => expect(answerOf(chat.current)).toBe(whole));
		expect(replays).toBe(1);
		expect(saved).toEqual([]);
		expect(engine.pendingAnswers()).toHaveLength(1);
	});
});
