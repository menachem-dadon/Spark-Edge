// Summarizes the old part of a conversation (compaction.ts has the rules): when to do it, the request to the model, and the
// summary on the last message that it covers. chat.svelte.ts calls it around the requests of an answer.
import { ApiError } from '$lib/api/client';
import {
	activityOf, compactionThreshold, estimateBody, estimateMessages, estimateText, partBody, partsOf, planCut, stepSizes, stepStarts, SUMMARY_PROMPT,
	summaryBody, summaryRoom, transcriptOf, usedTokens, viewOf, compactionRules
} from './compaction';
import * as engine from './engine';
import type { ApiMessage } from './request';
import type { ChatSettings } from './settings';
import { readChat, readSse, textChunks, type StreamEvent } from './stream';
import type { ChatMessage, Compaction } from './types';

export const CONTEXT_CODE = 'SE-CTX-EXCEEDED';
// With less room than this after the question, nothing useful can be written.
const SMALLEST_ANSWER = 64;

// Why a request does not fit in the context: the new message, the files of the project, or the whole conversation.
export type ContextReason = 'message' | 'project' | 'conversation';

export class ContextError extends Error {
	constructor(readonly reason: ContextReason) {
		super(reason);
		this.name = 'ContextError';
	}
}

// cut: the summary was longer than its room. empty: the model wrote nothing.
export class SummaryError extends Error {
	constructor(readonly reason: 'cut' | 'empty') {
		super(reason);
		this.name = 'SummaryError';
	}
}

export interface CompactWork {
	model: string;
	settings: ChatSettings;
	contextSize: number;
	// What the next request reads, from the first message.
	path: readonly ChatMessage[];
	// The last steps that the model did not read yet.
	pending: number;
	// The request of the chat for these messages.
	body: (path: readonly ChatMessage[]) => Promise<Record<string, unknown>>;
	// Stops the summary only.
	signal: AbortSignal;
	onStart: () => void;
	onEvent: (event: StreamEvent, part: number, parts: number) => void;
}

export interface Summarized {
	// The message that gets the summary.
	message: string;
	compact: Compaction;
}

interface Measure {
	tokens: number;
	// How far the guess of this file is from the count of the engine.
	ratio: number;
	exact: boolean;
}

// The size of the next request. The engine counts it only when the careful guess is near the limit, or when it is asked to.
async function measure(work: CompactWork, limit: number): Promise<Measure> {
	const body = await work.body(work.path);
	const guess = estimateBody(body);
	const used = usedTokens(work.path);
	const fresh = work.pending ? stepStarts(work.path).at(-work.pending) : undefined;
	const known = used === null ? 0 : used + (fresh === undefined ? 0 : estimateMessages(work.path.slice(fresh)));
	const careful = Math.max(guess, known);
	if (careful < limit) return { tokens: careful, ratio: 1, exact: false };
	const count = await engine.countTokens(body, work.signal);
	return count === null ? { tokens: careful, ratio: 1, exact: false } : { tokens: count, ratio: guess > 0 ? count / guess : 1, exact: true };
}

function threshold({ contextSize, settings }: CompactWork): number | null {
	return compactionThreshold(contextSize, settings.compactPercent, settings.max_tokens);
}

async function write(body: Record<string, unknown>, work: CompactWork, part: number, parts: number): Promise<string> {
	let text = '';
	let finish: string | null = null;
	for await (const event of readChat(readSse(textChunks(await engine.startWork(body, work.signal))))) {
		if (event.type === 'error') throw new ApiError(0, event.message, event.code);
		if (event.type === 'delta') text += event.content;
		if (event.type === 'done') finish = event.finishReason;
		work.onEvent(event, part, parts);
	}
	work.signal.throwIfAborted();
	if (finish === 'length') throw new SummaryError('cut');
	const clean = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
	// A stream without an end broke in the middle.
	if (!clean || finish === null) throw new SummaryError('empty');
	return clean;
}

// Asks for the summary of these messages. When they do not fit in one request, they are read part after part, and each part
// goes on from the summary of the ones before it.
export async function summarize(path: readonly ChatMessage[], work: CompactWork): Promise<string> {
	const { contextSize, model } = work;
	const prompt = work.settings.compactPrompt.trim() || SUMMARY_PROMPT;
	const room = summaryRoom(contextSize);
	const whole = summaryBody(await work.body(path), prompt, room);
	const guess = estimateBody(whole);
	const size = contextSize > 0 && guess + room > contextSize ? ((await engine.countTokens(whole, work.signal)) ?? guess) : guess;
	work.signal.throwIfAborted();
	// One request reads almost nothing again, so it may get half of the usual room. Parts are read from their start.
	const left = contextSize > 0 ? Math.min(room, contextSize - size) : room;
	if (left >= room / 2) {
		try {
			return await write({ ...whole, max_tokens: left }, work, 1, 1);
		} catch (reason) {
			const noRoom = (reason instanceof ApiError && reason.code === CONTEXT_CODE) || (reason instanceof SummaryError && reason.reason === 'cut' && left < room);
			if (!noRoom || contextSize <= 0) throw reason;
		}
	}
	const view = viewOf(path);
	const free = contextSize - 2 * room - estimateText(prompt) - 100;
	const parts = partsOf(transcriptOf(view.messages), Math.max(200, free));
	let summary = view.compact?.summary ?? '';
	for (const [index, part] of parts.entries()) summary = await write(partBody(model, summary, part, prompt, room), work, index + 1, parts.length);
	return summary;
}

// Summarizes the start of the path. null: there is nothing to summarize.
export async function compact(work: CompactWork, reason: 'full' | 'overflow' | 'hand', before: Measure): Promise<Summarized | null> {
	const { path, contextSize, settings } = work;
	const sizes = stepSizes(path, (messages) => estimateMessages(messages) * before.ratio);
	let { pending } = work;
	// Results of tools that do not fit by themselves are summarized too. A message of the user is always sent as it is.
	const last = sizes.slice(sizes.length - pending).reduce((sum, size) => sum + size, 0);
	if (pending > 0 && path.at(-1)?.role === 'tool' && contextSize > 0 && last + 2 * summaryRoom(contextSize) > contextSize) pending = 0;
	const cut = planCut(path, { sizes, pending, most: settings.compactKeep, contextSize, reason });
	const end = cut === null ? undefined : path[cut - 1];
	if (cut === null || !end) return null;
	const covered = path.slice(0, cut);
	const view = viewOf(covered);
	if (reason === 'full' && estimateMessages(view.messages) * before.ratio < (contextSize * compactionRules.leastPercent) / 100) return null;
	work.onStart();
	const summary = await summarize(covered, work);
	const tools = activityOf(view.messages, view.compact?.tools);
	const seen = path.at(-1)?.id ?? end.id;
	return { message: end.id, compact: { summary, ...(tools.length ? { tools } : {}), model: work.model, created_at: Date.now(), seen, before: Math.round(before.tokens) } };
}

// Before a question to the model, and between the rounds of its tools.
export async function whenFull(work: CompactWork): Promise<Summarized | null> {
	const limit = threshold(work);
	if (!work.settings.autoCompact || limit === null) return null;
	const size = await measure(work, limit);
	return size.tokens >= limit ? compact(work, 'full', size) : null;
}

export async function byReason(work: CompactWork, reason: 'overflow' | 'hand'): Promise<Summarized | null> {
	return compact(work, reason, await measure(work, 0));
}

// The size of the conversation after its summary, for the ring in the message box and the message to the user.
export async function sizeAfter(work: CompactWork, path: readonly ChatMessage[]): Promise<number> {
	const body = await work.body(path);
	return (await engine.countTokens(body)) ?? estimateBody(body);
}

// A request that the engine would refuse, or that leaves no room for an answer, is not sent. Only an exact count decides it.
export async function checkFits(work: CompactWork, project: boolean): Promise<void> {
	if (work.contextSize <= 0) return;
	const size = await measure(work, Math.floor(work.contextSize * 0.8));
	if (size.exact && size.tokens + SMALLEST_ANSWER > work.contextSize) throw new ContextError(await reasonOf(work, project));
}

// What fills the context, for the explanation that the user gets.
export async function reasonOf(work: CompactWork, project: boolean): Promise<ContextReason> {
	const messages = ((await work.body(work.path)).messages as ApiMessage[] | undefined) ?? [];
	const system = estimateBody({ messages: messages.filter((message) => message.role === 'system') });
	const all = estimateBody({ messages });
	if (project && system * 2 > all) return 'project';
	const start = stepStarts(work.path).at(-1);
	const last = start === undefined ? 0 : estimateMessages(work.path.slice(start));
	return last * 2 > all ? 'message' : 'conversation';
}
