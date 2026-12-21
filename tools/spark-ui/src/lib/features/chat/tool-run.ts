// One call of a tool inside an answer: which tool it is, what it gets, and the text that goes back to the model. The order of
// the calls, the approvals and the next question to the model are in chat.svelte.ts.
import { api, ApiError } from '$lib/api/client';
import type { StoredFile, ToolDefinition, ToolEntry } from '$lib/features/tools/types';
import { runWindowTool } from '$lib/features/tools/window-tools';
import type { ToolCallDelta } from './stream';
import type { ReasoningProfile } from './reasoning';
import type { Attachment, CallState, ChatMessage, ToolCallInfo } from './types';

// The tools of one answer. They stay the same until it ends, so the engine does not read the start of the conversation again.
export interface ToolKit {
	entries: ToolEntry[];
	definitions: ToolDefinition[];
	revoked: Set<string>;
	// The files attached to the conversation.
	files: Attachment[];
	math: boolean;
	vision: boolean;
	audio: boolean;
	// The longest result that the model gets, in characters.
	maxText: number;
	reasoning?: ReasoningProfile;
	knowledgeCutoff?: string;
}

export interface CallOutcome {
	state: CallState;
	text: string;
	extra?: Attachment[];
	milliseconds?: number;
}

// What the model reads when a tool did not run. English, as the rest of what the model gets from the program.
export const notRun = {
	denied: 'The user did not allow this tool call.',
	blocked: 'The user blocked this tool.',
	stopped: 'The user stopped the answer before this tool finished.',
	unknown: 'The window closed while this tool ran, so its result is unknown. It may have done its work. Check before running it again.',
	limit: 'This tool did not run: the answer reached its limit of tool calls. Answer with what you have.',
	custom: 'This tool is only shown to the user, and has no result.',
	off: 'This tool was turned off.'
} as const;

export const isOpen = (state: CallState | undefined) => state === 'queued' || state === 'approval' || state === 'running';

const UNKNOWN_CONTEXT = 64_000;

// About half of the context when the size is known: a token is about four characters.
export function longestResult(contextSize: number): number {
	return contextSize > 0 ? Math.max(4000, contextSize * 2) : UNKNOWN_CONTEXT;
}

export function cutResult(text: string, max: number): string {
	if (text.length <= max) return text;
	return `${text.slice(0, max)}\n\n[The result was cut: ${max} of ${text.length} characters are here. Ask for a smaller part.]`;
}

// The arguments the model wrote, or null when they are not a JSON object. A tool without parameters may get empty text.
export function argumentsOf(call: ToolCallDelta | undefined): Record<string, unknown> | null {
	const text = call?.function?.arguments ?? '';
	if (!text.trim()) return {};
	try {
		const value: unknown = JSON.parse(text);
		return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

// Every call of a message with an id of its own. Some models write none, or the same one twice.
export function withIds(calls: readonly ToolCallDelta[], create: () => string): ToolCallDelta[] {
	const used = new Set<string>();
	return calls.map((call) => {
		const id = call.id && !used.has(call.id) ? call.id : create();
		used.add(id);
		return { ...call, id, type: 'function' };
	});
}

// What the interface keeps about a call before it runs.
export function infoOf(name: string, entry: ToolEntry | undefined): ToolCallInfo {
	const info: ToolCallInfo = { name, state: 'queued' };
	if (!entry) return info;
	info.source = entry.source;
	info.kind = entry.kind;
	if (entry.title) info.title = entry.title;
	if (entry.server_name) info.server_name = entry.server_name;
	if (entry.row_param) info.row_param = entry.row_param;
	return info;
}

function mediaOf(files: readonly StoredFile[], kit: ToolKit): Attachment[] {
	const result: Attachment[] = [];
	for (const file of files) {
		const type = file.mime.startsWith('image/') ? 'image' : file.mime.startsWith('audio/') ? 'audio' : null;
		if (type === 'image' ? kit.vision : type === 'audio' && kit.audio) result.push({ type: type as 'image' | 'audio', name: file.name, size: file.size, mime: file.mime, attachment: file.id });
	}
	return result;
}

// Runs one call. The state "approval" in the answer means that the manager wants the user to allow it first.
export async function runCall(entry: ToolEntry | undefined, name: string, values: Record<string, unknown> | null, options: { conversation: string; approved: boolean; kit: ToolKit; signal: AbortSignal }): Promise<CallOutcome> {
	const { kit, signal } = options;
	if (!entry) return { state: 'error', text: `There is no tool named "${name}". The tools are: ${kit.entries.map((item) => item.name).join(', ')}` };
	if (entry.source === 'custom') return { state: 'custom', text: notRun.custom };
	if (!values) return { state: 'error', text: 'The arguments are not a valid JSON object. Write them again.' };
	const started = performance.now();
	const spent = () => Math.round(performance.now() - started);
	try {
		if (entry.source === 'window') {
			const result = await runWindowTool(entry.name, values, { files: kit.files, math: kit.math, vision: kit.vision, audio: kit.audio, signal });
			return { state: result.error ? 'error' : 'done', text: cutResult(result.text, kit.maxText), milliseconds: spent(), ...(result.extra?.length ? { extra: result.extra } : {}) };
		}
		const result = await api.callTool({ name: entry.name, source: entry.source, server: entry.server, tool: entry.tool, arguments: values, conversation: options.conversation, approved: options.approved }, signal);
		const extra = mediaOf(result.attachments, kit);
		const hidden = result.attachments.length - extra.length;
		const text = hidden > 0 ? `${result.text}\n[${hidden} attached files that you cannot see or hear were left out. The user can see them.]`.trim() : result.text;
		return { state: result.error ? 'error' : 'done', text: cutResult(text, kit.maxText), milliseconds: result.milliseconds, ...(extra.length ? { extra } : {}) };
	} catch (reason) {
		if (signal.aborted) return { state: 'stopped', text: notRun.stopped, milliseconds: spent() };
		if (reason instanceof ApiError) {
			if (reason.status === 409 && reason.reason === 'approval') return { state: 'approval', text: '' };
			if (reason.reason === 'blocked') return { state: 'blocked', text: notRun.blocked };
			if (reason.reason === 'off') return { state: 'error', text: notRun.off };
		} else if (entry.source !== 'window') {
			// No answer from the manager at all: the connection broke after the tool was asked for.
			return { state: 'unknown', text: notRun.unknown, milliseconds: spent() };
		}
		return { state: 'error', text: `The tool failed: ${reason instanceof Error ? reason.message : String(reason)}`, milliseconds: spent() };
	}
}

// The tool messages that answer one message of the model, in order.
export function resultsAfter(path: readonly ChatMessage[], asked: string): ChatMessage[] {
	const at = path.findIndex((message) => message.id === asked);
	const result: ChatMessage[] = [];
	if (at < 0) return result;
	for (const message of path.slice(at + 1)) {
		if (message.role !== 'tool') break;
		result.push(message);
	}
	return result;
}

// The files of a conversation that the model can ask for again.
export function filesOf(path: readonly ChatMessage[]): Attachment[] {
	return path.filter((message) => message.role === 'user').flatMap((message) => message.extra ?? []);
}
