// Summarizes the old part of a conversation (compaction.ts has the rules): when to do it, the request to the model, and the
// summary on the last message that it covers. chat.svelte.ts calls it around the requests of an answer.
import { ApiError } from '$lib/api/client';
import {
	activityOf, compactionRules, compactionThreshold, estimateBody, estimateMessages, estimateText, leastCovered, partBody, partsOf, planCut, stepSizes, stepStarts,
	summaryBody, summaryQuestion, summaryRoom, summaryShare, transcriptOf, usedTokens, viewOf, type CompactReason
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

// summary: the message that gets the summary, and the summary. short: the old part is too small for one, with its size and the
// size it needs. small: the summary was written and did not make the conversation clearly smaller, so it is not kept.
export type Outcome =
	| { kind: 'summary'; message: string; compact: Compaction }
	| { kind: 'short'; covered: number; least: number }
	| { kind: 'small'; before: number; after: number };

interface Measure {
	tokens: number;
	// The size by the guess of this file.
	guess: number;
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
	if (careful < limit) return { tokens: careful, guess, ratio: 1, exact: false };
	const count = await engine.countTokens(body, work.signal);
	return count === null ? { tokens: careful, guess, ratio: 1, exact: false } : { tokens: count, guess, ratio: guess > 0 ? count / guess : 1, exact: true };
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

// Asks for the summary of these messages, which take this many tokens. When they do not fit in one request, they are read part
// after part, and each part goes on from the summary of the ones before it.
export async function summarize(path: readonly ChatMessage[], work: CompactWork, covered: number): Promise<string> {
	const { contextSize, model } = work;
	const prompt = summaryQuestion(work.settings.compactPrompt, covered);
	const { text, thinking } = summaryShare(summaryRoom(contextSize), covered);
	const room = text + thinking;
	const whole = summaryBody(await work.body(path), prompt, room, thinking);
	const guess = estimateBody(whole);
	const size = contextSize > 0 && guess + room > contextSize ? ((await engine.countTokens(whole, work.signal)) ?? guess) : guess;
	work.signal.throwIfAborted();
	// One request reads almost nothing again, so it may get half of the usual room. Parts are read from their start.
	const left = contextSize > 0 ? Math.min(room, contextSize - size) : room;
	if (left >= room / 2) {
		try {
			return await write({ ...whole, max_tokens: left, thinking_budget_tokens: Math.min(thinking, Math.floor(left / 3)) }, work, 1, 1);
		} catch (reason) {
			const noRoom = (reason instanceof ApiError && reason.code === CONTEXT_CODE) || (reason instanceof SummaryError && reason.reason === 'cut' && left < room);
			if (!noRoom || contextSize <= 0) throw reason;
		}
	}
	const view = viewOf(path);
	const free = contextSize - 2 * room - estimateText(prompt) - 100;
	const parts = partsOf(transcriptOf(view.messages), Math.max(200, free));
	let summary = view.compact?.summary ?? '';
	for (const [index, part] of parts.entries()) summary = await write(partBody(model, summary, part, prompt, room, thinking), work, index + 1, parts.length);
	return summary;
}

// The summary stays only when the next request becomes clearly smaller with it. One that a full context needs has to be smaller
// at all.
async function keep(work: CompactWork, path: readonly ChatMessage[], before: Measure, reason: CompactReason, message: string, compact: Compaction): Promise<Outcome> {
	const body = await work.body(path.map((item) => (item.id === message ? { ...item, compact } : item)));
	const count = before.exact ? await engine.countTokens(body, work.signal) : null;
	const after = count ?? Math.round(estimateBody(body) * (before.guess > 0 ? before.tokens / before.guess : 1));
	work.signal.throwIfAborted();
	const most = reason === 'overflow' ? before.tokens - 1 : before.tokens * (1 - compactionRules.leastGain / 100);
	return after <= most ? { kind: 'summary', message, compact: { ...compact, after } } : { kind: 'small', before: Math.round(before.tokens), after };
}

// Summarizes the start of the path.
export async function compact(work: CompactWork, reason: CompactReason, before: Measure): Promise<Outcome> {
	const { path, contextSize, settings } = work;
	const sizes = stepSizes(path, (messages) => estimateMessages(messages) * before.ratio);
	let { pending } = work;
	// Results of tools that do not fit by themselves are summarized too. A message of the user is always sent as it is.
	const last = sizes.slice(sizes.length - pending).reduce((sum, size) => sum + size, 0);
	if (pending > 0 && path.at(-1)?.role === 'tool' && contextSize > 0 && last + 2 * summaryRoom(contextSize) > contextSize) pending = 0;
	const least = leastCovered(before.tokens, reason);
	// By hand, fewer steps stay when the usual number leaves too little to summarize.
	const tries = reason === 'hand' ? [settings.compactKeep, Math.min(settings.compactKeep, compactionRules.keptByHand)] : [settings.compactKeep];
	let covered = 0;
	for (const most of tries) {
		const cut = planCut(path, { sizes, pending, most, contextSize, reason });
		const end = cut === null ? undefined : path[cut - 1];
		if (cut === null || !end) continue;
		const messages = path.slice(0, cut);
		const view = viewOf(messages);
		covered = Math.round(estimateMessages(view.messages) * before.ratio);
		if (covered < least) continue;
		work.onStart();
		const summary = await summarize(messages, work, covered);
		const tools = activityOf(view.messages, view.compact?.tools);
		const seen = path.at(-1)?.id ?? end.id;
		return keep(work, path, before, reason, end.id, { summary, ...(tools.length ? { tools } : {}), model: work.model, created_at: Date.now(), seen, before: Math.round(before.tokens) });
	}
	return { kind: 'short', covered, least };
}

// Writes the summary of the same messages again, by the same rules. The old one stays until the new one is better than none.
export async function compactAgain(work: CompactWork, message: string): Promise<Outcome> {
	const old = work.path.find((item) => item.id === message)?.compact;
	const path = work.path.map((item) => (item.id === message ? { ...item, compact: undefined } : item));
	const plain = { ...work, path };
	const before = await measure(plain, 0);
	const messages = path.slice(0, path.findIndex((item) => item.id === message) + 1);
	const view = viewOf(messages);
	const covered = Math.round(estimateMessages(view.messages) * before.ratio);
	const least = leastCovered(before.tokens, 'hand');
	if (!old || covered < least) return { kind: 'short', covered, least };
	work.onStart();
	const summary = await summarize(messages, plain, covered);
	const { tools: _, ...rest } = old;
	const tools = activityOf(view.messages, view.compact?.tools);
	return keep(plain, path, before, 'hand', message, { ...rest, summary, ...(tools.length ? { tools } : {}), model: work.model });
}

// A conversation that is too short for a summary even by the careful guess, so no model has to load to say it.
export function surelyShort(path: readonly ChatMessage[], settings: ChatSettings): Outcome | null {
	const kept = Math.min(settings.compactKeep, compactionRules.keptByHand);
	const cut = planCut(path, { sizes: stepSizes(path, estimateMessages), pending: 0, most: kept, contextSize: 0, reason: 'hand' });
	const covered = cut === null ? 0 : estimateMessages(viewOf(path.slice(0, cut)).messages);
	return covered < compactionRules.leastTokens ? { kind: 'short', covered, least: compactionRules.leastTokens } : null;
}

// Before a question to the model, and between the rounds of its tools.
export async function whenFull(work: CompactWork): Promise<Outcome | null> {
	const limit = threshold(work);
	if (!work.settings.autoCompact || limit === null) return null;
	const size = await measure(work, limit);
	return size.tokens >= limit ? compact(work, 'full', size) : null;
}

export async function byReason(work: CompactWork, reason: 'overflow' | 'hand'): Promise<Outcome> {
	return compact(work, reason, await measure(work, 0));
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
