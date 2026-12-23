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
	// The user asked for a summary of a short conversation: the last question and its answer stay.
	keptByHand: 2,
	// A summary by itself is worth its time only when it covers at least this share of the context.
	leastPercent: 5
} as const;

// The text of llama.cpp. What the tools did is written by the program after the summary, so the model does not list it.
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

The files, the searches and the commands of the tools are listed after the summary on their own: do not list them, but say what was learned from the ones that matter. Write in the language of the user. Be brief and concrete. Return ONLY the summary.`;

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
	reason: 'full' | 'overflow' | 'hand';
}

// How many messages of the path go into the summary, or null when there is nothing to summarize.
export function planCut(path: readonly ChatMessage[], { sizes, pending, most, contextSize, reason }: PlanOptions): number | null {
	const read = sizes.slice(0, sizes.length - pending);
	const room = contextSize > 0 ? Math.floor((contextSize * compactionRules.keptPercent) / 100) : null;
	let kept = keptSteps(read, most, room);
	if (reason === 'overflow') kept = Math.max(0, Math.min(kept, compactionRules.keptAfterOverflow, read.length - 1));
	if (reason === 'hand' && kept >= read.length) kept = compactionRules.keptByHand;
	return cutAt(path, kept + pending);
}

// The tokens at which a conversation is summarized: a share of the context, and earlier when the longest answer needs the room.
// null: the size of the context is not known.
export function compactionThreshold(contextSize: number, percent: number, maxTokens: number | null): number | null {
	if (contextSize <= 0 || !Number.isFinite(percent) || percent < 1) return null;
	const budget = Math.floor((contextSize * Math.min(100, percent)) / 100);
	return maxTokens && maxTokens > 0 && maxTokens < contextSize ? Math.min(budget, contextSize - maxTokens) : budget;
}

// The room for the text of a summary.
export function summaryRoom(contextSize: number): number {
	return contextSize > 0 ? Math.max(256, Math.min(4096, Math.floor(contextSize / 4))) : 4096;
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

// A question after the conversation. Two messages of the user in a row break the template of some models, so the text goes
// into the last one when it is of the user.
export function withQuestion(messages: readonly ApiMessage[], text: string): ApiMessage[] {
	const last = messages.at(-1);
	if (last?.role !== 'user') return [...messages, { role: 'user', content: text }];
	const content = typeof last.content === 'string' ? `${last.content}\n\n${text}` : [...last.content, { type: 'text' as const, text }];
	return [...messages.slice(0, -1), { ...last, content }];
}

const work = { stream: true, return_progress: true, sse_ping_interval: 1, reasoning_format: 'auto', temperature: 0.3 } as const;
const sameStart = ['model', 'reasoning_effort', 'thinking_budget_tokens', 'chat_template_kwargs'] as const;

// The request for a summary: the same messages and tools as the next message of the conversation, and the question after them.
// The engine has read almost all of it already, so only the question is new.
export function summaryBody(conversation: Record<string, unknown>, prompt: string, room: number): Record<string, unknown> {
	return {
		...Object.fromEntries(sameStart.filter((key) => conversation[key] !== undefined).map((key) => [key, conversation[key]])),
		messages: withQuestion(conversation.messages as ApiMessage[], prompt),
		...(conversation.tools ? { tools: conversation.tools, tool_choice: 'none' } : {}),
		...work,
		max_tokens: room
	};
}

// The request for one part of a conversation that is too large: what the parts before it say, and the text of this one.
export function partBody(model: string, earlier: string, part: string, prompt: string, room: number): Record<string, unknown> {
	const content = [earlier && `Summary of the earlier part of a conversation:\n\n${earlier}`, `${earlier ? 'The conversation goes on' : 'A conversation'}:\n\n${part}`, prompt].filter(Boolean).join('\n\n---\n\n');
	return { model, messages: [{ role: 'user', content }], thinking_budget_tokens: 0, chat_template_kwargs: { enable_thinking: false }, ...work, max_tokens: room };
}
