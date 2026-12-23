// The shape of conversations as the manager keeps them (/api/conversations).
import type { ToolKind, ToolSource } from '$lib/features/tools/types';
import type { Timings, ToolCallDelta } from './stream';

export type Role = 'system' | 'user' | 'assistant' | 'tool';
export type AttachmentKind = 'image' | 'audio' | 'video' | 'pdf' | 'text';

export interface Attachment {
	type: AttachmentKind;
	name: string;
	size?: number;
	mime?: string;
	// The file on the manager (/api/attachments/<id>), for images, sound, video and PDF files.
	attachment?: string;
	// The text of a text file, or of a PDF file read as text.
	text?: string;
	// The pages of a PDF file sent as images, each a file on the manager.
	pages?: string[];
	width?: number;
	height?: number;
	// A voice message: how long it is, and the words that were said when a speech model found them.
	seconds?: number;
	transcript?: string;
}

export type FinishReason = 'stop' | 'length' | 'aborted' | 'error' | 'tool_calls';

// queued, approval and running: the call did not end yet. approval: the user has to allow it.
// stopped: the user stopped the answer. unknown: the window closed while the tool ran, so nobody saw how it ended.
// custom: a custom tool, which is only shown.
export type CallState = 'queued' | 'approval' | 'running' | 'done' | 'error' | 'denied' | 'blocked' | 'stopped' | 'unknown' | 'custom';

// What the UI keeps about one call, in the message that carries its result. The text for the model is the message content.
export interface ToolCallInfo {
	name: string;
	state: CallState;
	source?: ToolSource;
	title?: string;
	server_name?: string;
	kind?: ToolKind;
	row_param?: string;
	// The user allowed this call.
	approved?: boolean;
	milliseconds?: number;
}

// What one tool did in the messages that a summary covers: how many times it ran, and the last files, searches or commands.
export interface ToolActivity {
	name: string;
	count: number;
	values: string[];
}

// The summary of everything up to and with the message that has it. The model reads it instead of these messages.
export interface Compaction {
	summary: string;
	tools?: ToolActivity[];
	model: string;
	created_at: number;
	// The last message that was there when the summary was made. The numbers of the answers up to it are from before the summary.
	seen: string;
	// The tokens of the conversation before the summary and after it.
	before?: number;
	after?: number;
}

export interface ChatMessage {
	spark_meta?: string;
	spark_reasoning?: { reasoning_effort?: string; enable_thinking?: boolean };
	id: string;
	parent: string | null;
	children: string[];
	role: Role;
	content: string;
	reasoning?: string;
	extra?: Attachment[];
	model?: string;
	created_at: number;
	timings?: Timings;
	completion_id?: string;
	finish?: FinishReason | null;
	error?: string;
	// How long the model thought, and how long the first word took, in milliseconds.
	thinking_ms?: number;
	first_token_ms?: number;
	// A comparison: how long the model loaded before this answer. chosen_over: the answer won against the one of this model.
	load_ms?: number;
	chosen_over?: string;
	tool_calls?: ToolCallDelta[];
	tool_call_id?: string;
	tool?: ToolCallInfo;
	compact?: Compaction;
}

export interface Conversation {
	id: string;
	name: string;
	created_at: number;
	updated_at: number;
	pinned: boolean;
	model: string;
	settings: Record<string, unknown>;
	current: string | null;
	messages: ChatMessage[];
	revision: number;
	forked_from?: string;
	// The project that the conversation belongs to.
	project?: string;
}

export interface ConversationSummary {
	id: string;
	name: string;
	created_at: number;
	updated_at: number;
	pinned: boolean;
	model: string;
	messages: number;
	revision: number;
	// The conversation that this one branched from.
	forked_from?: string;
	project?: string;
	// One question to two models (compare.svelte.ts).
	compare?: boolean;
	// A search: where the words are first (the name, the text of a message, the name of an attached file), how many messages
	// have them, and the first of these messages.
	match?: 'name' | 'message' | 'file';
	matches?: number;
	message?: string;
	snippet?: string;
	deleted_at?: number;
}

export interface ConversationList {
	conversations: ConversationSummary[];
	revision: number;
}

export interface StoredAttachment {
	id: string;
	name: string;
	mime: string;
	size: number;
	created_at: number;
}
