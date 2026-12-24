// Compaction of a long conversation, after llama.cpp (ui/apps/chat/src/lib/utils/compaction.ts, MIT license): the model
// summarizes the old part, and the next requests start from the summary. The messages themselves stay as they are: the summary
// is kept on the last message that it covers. This file has the rules; compactor.ts asks the model and changes the conversation.
import type { ApiMessage } from './request';
import type { ChatMessage, Compaction, ToolActivity } from './types';

export const compactionRules = {
	// The last steps that stay word for word take at most this share of the context together, however few they are.
	keptPercent: 20,
	// After a request that did not fit, their sizes were guessed too low: at most the last one stays.
	keptAfterOverflow: 1,
	// The user asked for a summary, and the usual steps leave too little for it: the last question and its answer stay.
	keptByHand: 2,
	// By hand there is something to summarize from this many tokens in the old part, about two pages. A summary with its headings
	// takes a few hundred.
	leastTokens: 1000,
	// The model is asked for a summary of at most this share of what it covers.
	summaryPercent: 40,
	// A summary stays only when the whole conversation, with its tools and files, becomes smaller by this share.
	leastGain: 10,
	// How long the model may think before it writes the summary.
	thinking: 512
} as const;

// The text of llama.cpp, with two lines that small models need: they lost the name and the numbers of the user, and wrote this
// request into the summary. What the tools did is written by the program after it, so the model does not list it.
export const SUMMARY_PROMPT = `Summarize this conversation so it can continue seamlessly in a fresh context, for the assistant that will resume it. If it opens with an earlier summary, carry over everything in it that still holds. Use these sections, leaving out any that would be empty:

## Goal
## Constraints and preferences
## Progress
### Done
### In progress
### Blocked
## Key decisions
## Next steps
## Critical context

The files, the searches and the commands of the tools are listed after the summary on their own: do not list them, but say what was learned from the ones that matter. The critical context has the name of the user, if they gave it, what they told about themselves, and every number and date that matters. This request is not a part of the conversation: write nothing about it or about the length of the summary. Write in the language of the user. Be brief and concrete. Return ONLY the summary.`;

// The last words of the thinking when its time is over. Without them a small model goes on with its plan in the summary itself.
export const THINKING_END = '\n\nNow I write only the summary itself.\n';

// The question for a summary, with how long it may be: a short conversation needs a shorter one. A word takes one to three
// tokens, by its language. The words of the user stay as they are.
export function summaryQuestion(own: string, covered: number): string {
	if (own.trim()) return own.trim();
	const words = Math.max(60, Math.round((covered * compactionRules.summaryPercent) / 100 / 2.2 / 10) * 10);
	return words < 1000 ? `${SUMMARY_PROMPT} At most ${words} words.` : SUMMARY_PROMPT;
}

export interface View {
	system: ChatMessage[];
	compact?: Compaction;
	messages: ChatMessage[];
}

const summarized = (message: ChatMessage) => Boolean(message.compact?.summary.trim());

// What the model reads of a path: the system messages, the last summary, and everything after the message it covers.
export function viewOf(path: readonly ChatMessage[]): View {
	const at = path.findLastIndex(summarized);
	if (at < 0) return { system: [], messages: [...path] };
	return { system: path.slice(0, at + 1).filter((message) => message.role === 'system'), compact: path[at]?.compact, messages: path.slice(at + 1) };
}

export function summaryText(compact: Compaction): string {
	const tools = activityText(compact.tools ?? []);
	return `This conversation was compacted. Summary of the earlier exchange:\n\n${compact.summary}${tools ? `\n\n${tools}` : ''}`;
}

// Where each step after the last summary starts. A step is what the model reads as one unit: a message of the user, or an
// answer with the results of its tools, so a call is never separated from its result.
export function stepStarts(path: readonly ChatMessage[]): number[] {
	const from = path.findLastIndex(summarized) + 1;
	return path.flatMap((message, index) => (index >= from && (message.role === 'user' || message.role === 'assistant') ? [index] : []));
}

export function stepSizes(path: readonly ChatMessage[], size: (messages: readonly ChatMessage[]) => number): number[] {
	const starts = stepStarts(path);
	return starts.map((start, index) => size(path.slice(start, starts[index + 1] ?? path.length)));
}

// How many messages of the path a summary covers when the last steps stay. null: no step is left to summarize.
export function cutAt(path: readonly ChatMessage[], kept: number): number | null {
	const starts = stepStarts(path);
	const covered = starts.length - kept;
	if (covered < 1) return null;
	return kept > 0 ? (starts[covered] ?? null) : path.length;
}

// How many of the last steps stay: at most "most", and only as many as fit in the room together. A step that is too large for
// it is summarized too, also when it is the last one.
export function keptSteps(sizes: readonly number[], most: number, room: number | null): number {
	let kept = 0;
	let tokens = 0;
	for (let at = sizes.length - 1; at >= 0 && kept < most; at--) {
		tokens += sizes[at] ?? 0;
		if (room !== null && tokens > room) break;
		kept++;
	}
	return kept;
}

export interface PlanOptions {
	sizes: readonly number[];
	// The last steps that the model did not read yet, such as the new message. They always stay.
	pending: number;
	most: number;
	contextSize: number;
	reason: CompactReason;
}

export type CompactReason = 'full' | 'overflow' | 'hand';

// How many tokens a summary has to cover, so that it makes a conversation of this size clearly smaller.
export function leastCovered(total: number, reason: CompactReason): number {
	if (reason === 'overflow') return 0;
	const { leastTokens, summaryPercent, leastGain } = compactionRules;
	const gain = Math.ceil((total * leastGain) / (100 - summaryPercent));
	return reason === 'hand' ? Math.max(leastTokens, gain) : gain;
}

// How many messages of the path go into the summary, or null when there is nothing to summarize.
export function planCut(path: readonly ChatMessage[], { sizes, pending, most, contextSize, reason }: PlanOptions): number | null {
	const read = sizes.slice(0, sizes.length - pending);
	const room = contextSize > 0 ? Math.floor((contextSize * compactionRules.keptPercent) / 100) : null;
	let kept = keptSteps(read, most, room);
	if (reason === 'overflow') kept = Math.max(0, Math.min(kept, compactionRules.keptAfterOverflow, read.length - 1));
	return cutAt(path, kept + pending);
}

// The tokens at which a conversation is summarized: a share of the context, and earlier when the longest answer needs the room.
// null: the size of the context is not known.
export function compactionThreshold(contextSize: number, percent: number, maxTokens: number | null): number | null {
	if (contextSize <= 0 || !Number.isFinite(percent) || percent < 1) return null;
	const budget = Math.floor((contextSize * Math.min(100, percent)) / 100);
	return maxTokens && maxTokens > 0 && maxTokens < contextSize ? Math.min(budget, contextSize - maxTokens) : budget;
}

// The room for a summary, with the thinking before it.
export function summaryRoom(contextSize: number): number {
	return contextSize > 0 ? Math.max(256, Math.min(4096, Math.floor(contextSize / 4))) : 4096;
}

// How the room is shared. A summary that is almost as long as what it covers is of no use, so it gets no room for that.
export function summaryShare(room: number, covered: number): { text: number; thinking: number } {
	const thinking = Math.min(compactionRules.thinking, Math.floor(room / 3));
	return { thinking, text: Math.min(room - thinking, Math.max(256, Math.ceil(covered * 0.9))) };
}

// The tokens of the conversation by the numbers of the last answer. The numbers from before a summary do not count: after it,
// the size that was measured with it does. null: not known.
export function usedTokens(path: readonly ChatMessage[]): number | null {
	const at = path.findLastIndex(summarized);
	const compact = path[at]?.compact;
	const seen = compact ? path.findIndex((message) => message.id === compact.seen) : -1;
	for (let index = path.length - 1; index > at; index--) {
		const message = path[index];
		if (message?.role !== 'assistant' || !message.timings) continue;
		if (compact && (seen >= 0 ? index <= seen : message.created_at <= compact.created_at)) break;
		return (message.timings.prompt_n ?? 0) + (message.timings.cache_n ?? 0) + (message.timings.predicted_n ?? 0);
	}
	return compact?.after ?? null;
}

// A careful guess of the tokens of a text, for when the engine cannot count them. English takes about four letters for a token
// and Hebrew about two, so one number for every language would be far too low for Hebrew.
export function estimateText(text: string): number {
	let latin = 0;
	let other = 0;
	let wide = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x80) latin++;
		else if (code < 0x2e80) other++;
		else wide++;
	}
	return Math.ceil(latin / 3 + other / 1.6 + wide);
}

// A picture, a sound or a video in a message.
const MEDIA_TOKENS = 1000;

export function estimateMessages(messages: readonly ChatMessage[]): number {
	let tokens = 0;
	for (const message of messages) {
		tokens += 8 + estimateText(message.content) + estimateText(message.reasoning ?? '');
		for (const call of message.tool_calls ?? []) tokens += estimateText(`${call.function?.name ?? ''}${call.function?.arguments ?? ''}`);
		for (const file of message.extra ?? []) tokens += file.type === 'text' || (file.type === 'pdf' && !file.pages?.length) ? estimateText(file.text ?? '') : MEDIA_TOKENS * (file.pages?.length || 1);
	}
	return tokens;
}

// The same guess for a whole request, with its system message and tools.
export function estimateBody(body: Record<string, unknown>): number {
	let tokens = body.tools ? estimateText(JSON.stringify(body.tools)) : 0;
	for (const message of (body.messages as ApiMessage[] | undefined) ?? []) {
		tokens += 8 + estimateText(message.reasoning_content ?? '') + (message.tool_calls ? estimateText(JSON.stringify(message.tool_calls)) : 0);
		if (typeof message.content === 'string') tokens += estimateText(message.content);
		else for (const part of message.content) tokens += part.type === 'text' ? estimateText(part.text) : MEDIA_TOKENS;
	}
	return tokens;
}

// The answer stopped because the context was full, and not because of its own limit.
export function endsAtContext(message: ChatMessage, contextSize: number, maxTokens: number | null): boolean {
	const timings = message.timings;
	if (message.finish !== 'length' || !timings || contextSize <= 0) return false;
	if (maxTokens && maxTokens > 0 && (timings.predicted_n ?? 0) >= maxTokens) return false;
	return (timings.prompt_n ?? 0) + (timings.cache_n ?? 0) + (timings.predicted_n ?? 0) >= contextSize - 8;
}

const MOST_VALUES = 20;
const LONGEST_VALUE = 160;

// What the tools of these messages worked on, after what an earlier summary has. The program keeps this list itself, so a
// summary never loses the name of a file.
export function activityOf(messages: readonly ChatMessage[], earlier: readonly ToolActivity[] = []): ToolActivity[] {
	const result = new Map(earlier.map((item) => [item.name, { ...item, values: [...item.values] }]));
	const calls = new Map(messages.flatMap((message) => (message.tool_calls ?? []).map((call) => [call.id, call.function?.arguments ?? ''] as const)));
	for (const message of messages) {
		if (message.role !== 'tool' || message.tool?.state !== 'done') continue;
		const entry = result.get(message.tool.name) ?? { name: message.tool.name, count: 0, values: [] };
		entry.count++;
		const value = shownValue(calls.get(message.tool_call_id) ?? '', message.tool.row_param);
		// The last use of a file is the one that counts, so it moves to the end.
		if (value) entry.values = [...entry.values.filter((item) => item !== value), value].slice(-MOST_VALUES);
		result.set(entry.name, entry);
	}
	return [...result.values()];
}

// The parameter that shows in the row of the call, or the first short text among the arguments.
function shownValue(text: string, param: string | undefined): string {
	let values: Record<string, unknown>;
	try {
		values = JSON.parse(text) as Record<string, unknown>;
	} catch {
		return '';
	}
	if (!values || typeof values !== 'object') return '';
	const value = param && typeof values[param] === 'string' ? values[param] : Object.values(values).find((item) => typeof item === 'string' && item.length <= LONGEST_VALUE);
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, LONGEST_VALUE) : '';
}

export function activityText(activity: readonly ToolActivity[]): string {
	if (!activity.length) return '';
	return ['Tool activity so far:', ...activity.map((item) => `- ${item.name} (${item.count}): ${item.values.join('; ') || 'no details'}`)].join('\n');
}

const speakers = { system: 'System', user: 'User', assistant: 'Assistant', tool: 'Tool result' } as const;

// The conversation as one text, for a conversation that is too large to be read in one request.
export function transcriptOf(messages: readonly ChatMessage[]): string {
	return messages
		.map((message) => {
			const files = (message.extra ?? []).map((file) => [`[File ${file.name}]`, file.text ?? file.transcript].filter(Boolean).join('\n'));
			const calls = (message.tool_calls ?? []).map((call) => `[Calls ${call.function?.name ?? ''} ${call.function?.arguments ?? ''}]`);
			return `${speakers[message.role]}:\n${[...files, message.content, ...calls].filter(Boolean).join('\n')}`;
		})
		.join('\n\n');
}

// The text in parts of at most this many tokens, cut between lines where it can be.
export function partsOf(text: string, tokens: number): string[] {
	const result: string[] = [];
	let part = '';
	let size = 0;
	const close = () => {
		if (part.trim()) result.push(part);
		part = '';
		size = 0;
	};
	for (let line of text.split(/(?<=\n)/)) {
		let cost = estimateText(line);
		if (size + cost > tokens) close();
		while (cost > tokens) {
			// One long line, such as a file without line ends.
			const length = Math.max(1, Math.floor((line.length * tokens) / cost));
			result.push(line.slice(0, length));
			line = line.slice(length);
			cost = estimateText(line);
		}
		part += line;
		size += cost;
	}
	close();
	return result;
}

// Where each summary shows: after the last message that was there when it was made, as the reader saw it then. The messages
// between the ones it covers and that place stayed word for word. Without that message (another version of it is open), the time
// of the summary tells the place.
export interface CompactPlace {
	message: string;
	compact: Compaction;
	kept: boolean;
}

export function compactPlaces(path: readonly ChatMessage[]): Map<string, CompactPlace[]> {
	const places = new Map<string, CompactPlace[]>();
	for (const [index, message] of path.entries()) {
		const { compact } = message;
		if (!compact) continue;
		let at = path.findIndex((item) => item.id === compact.seen);
		if (at < index) at = Math.max(index, path.findLastIndex((item) => item.created_at <= compact.created_at));
		const after = path[at] ?? message;
		const place = { message: message.id, compact, kept: path.slice(index + 1, at + 1).some((item) => item.role === 'user' || item.role === 'assistant') };
		places.set(after.id, [...(places.get(after.id) ?? []), place]);
	}
	return places;
}

// A question after the conversation. Two messages of the user in a row break the template of some models, so the text goes
// into the last one when it is of the user.
export function withQuestion(messages: readonly ApiMessage[], text: string): ApiMessage[] {
	const last = messages.at(-1);
	if (last?.role !== 'user') return [...messages, { role: 'user', content: text }];
	const content = typeof last.content === 'string' ? `${last.content}\n\n${text}` : [...last.content, { type: 'text' as const, text }];
	return [...messages.slice(0, -1), { ...last, content }];
}

const work = { stream: true, return_progress: true, sse_ping_interval: 1, reasoning_format: 'auto', temperature: 0.3 } as const;
const sameStart = ['model', 'reasoning_effort', 'chat_template_kwargs'] as const;

// The room of the request, and the part of it for thinking. The thinking comes apart from the text and is not kept.
function roomFor(room: number, thinking: number): Record<string, unknown> {
	return { max_tokens: room, thinking_budget_tokens: thinking, reasoning_budget_message: THINKING_END };
}

// The request for a summary: the same messages and tools as the next message of the conversation, and the question after them.
// The engine has read almost all of it already, so only the question is new.
export function summaryBody(conversation: Record<string, unknown>, prompt: string, room: number, thinking: number): Record<string, unknown> {
	return {
		...Object.fromEntries(sameStart.filter((key) => conversation[key] !== undefined).map((key) => [key, conversation[key]])),
		messages: withQuestion(conversation.messages as ApiMessage[], prompt),
		...(conversation.tools ? { tools: conversation.tools, tool_choice: 'none' } : {}),
		...work,
		...roomFor(room, thinking)
	};
}

// The request for one part of a conversation that is too large: what the parts before it say, and the text of this one.
export function partBody(model: string, earlier: string, part: string, prompt: string, room: number, thinking: number): Record<string, unknown> {
	const content = [earlier && `Summary of the earlier part of a conversation:\n\n${earlier}`, `${earlier ? 'The conversation goes on' : 'A conversation'}:\n\n${part}`, prompt].filter(Boolean).join('\n\n---\n\n');
	return { model, messages: [{ role: 'user', content }], chat_template_kwargs: { enable_thinking: false }, ...work, ...roomFor(room, thinking) };
}
