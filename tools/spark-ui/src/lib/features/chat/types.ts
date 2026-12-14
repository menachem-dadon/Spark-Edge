// The shape of conversations as the manager keeps them (/api/conversations).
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
}

export type FinishReason = 'stop' | 'length' | 'aborted' | 'error' | 'tool_calls';

export interface ChatMessage {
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
	tool_calls?: ToolCallDelta[];
	tool_call_id?: string;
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
	match?: 'name' | 'message';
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
