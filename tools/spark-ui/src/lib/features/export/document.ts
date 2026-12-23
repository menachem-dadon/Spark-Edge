// What a conversation looks like in a file, before it becomes Markdown, a page for PDF, or Word: who said what, in order.
import { readComparison } from '$lib/features/chat/comparison';
import type { Timings } from '$lib/features/chat/stream';
import { pathTo } from '$lib/features/chat/tree';
import { textOf, timingsOf, turnsOf, type Turn } from '$lib/features/chat/turns';
import type { Attachment, Conversation } from '$lib/features/chat/types';
import { spoken } from '$lib/features/voice/message';

export type ExportFormat = 'md' | 'pdf' | 'docx';
export type ExportDirection = 'auto' | 'rtl' | 'ltr';

export interface ExportOptions {
	direction: ExportDirection;
	// The numbers of the engine under each answer.
	engine: boolean;
	thinking: boolean;
	// Pictures and attached files.
	files: boolean;
}

export interface ExportPart {
	who: 'user' | 'model';
	name: string;
	text: string;
	thinking: string;
	engine: string;
	files: Attachment[];
}

export interface ExportDocument {
	title: string;
	// When it was written and by which model.
	about: string;
	parts: ExportPart[];
}

// The words and the numbers of the file, in the language of the user.
export interface ExportWords {
	locale: string;
	dir: 'rtl' | 'ltr';
	you: string;
	answer: string;
	untitled: string;
	thinking: string;
	files: string;
	about: (at: number, models: string) => string;
	model: (id: string) => string;
	engine: (timings: Timings | undefined, tools: readonly string[]) => string;
}

// A code block that the model did not close, as in an answer that was stopped, would take in everything after it.
export function closeCode(text: string): string {
	let open = '';
	for (const line of text.split(/\r\n?|\n/)) {
		const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
		if (!mark) continue;
		if (!open) {
			if (mark[1]![0] === '~' || !mark[2]!.includes('`')) open = mark[1]!;
		} else if (mark[1]![0] === open[0] && mark[1]!.length >= open.length && !mark[2]!.trim()) open = '';
	}
	return open ? `${text}\n${open}` : text;
}

// The turns in the order of the file. In a comparison each question comes once, with the answers of both models after it.
function inOrder({ messages, current, settings }: Pick<Conversation, 'messages' | 'current' | 'settings'>): Turn[] {
	const leaves = readComparison(settings)?.answers ?? [current];
	const paths = leaves.map((leaf) => turnsOf(pathTo(messages, leaf)));
	return (paths[0] ?? []).flatMap((turn, at) => (turn.kind === 'user' ? [turn] : paths.flatMap((path) => path[at] ?? [])));
}

export function describe(conversation: Pick<Conversation, 'name' | 'messages' | 'current' | 'updated_at' | 'settings'>, options: ExportOptions, words: ExportWords): ExportDocument {
	const parts: ExportPart[] = [];
	const models: string[] = [];
	for (const turn of inOrder(conversation)) {
		if (turn.kind === 'user') {
			const { content, extra } = turn.message;
			parts.push({ who: 'user', name: words.you, text: closeCode([spoken(extra), content.trim()].filter(Boolean).join('\n\n')), thinking: '', engine: '', files: extra ?? [] });
			continue;
		}
		const messages = turn.parts.map((part) => part.message);
		const model = messages.findLast((message) => message.model)?.model ?? '';
		const name = model ? words.model(model) : words.answer;
		const tools = [...new Set(turn.parts.flatMap((part) => part.results).map((message) => message.tool?.title || message.tool?.name || '').filter(Boolean))];
		const part: ExportPart = {
			who: 'model',
			name,
			text: closeCode(textOf(turn)),
			thinking: options.thinking ? closeCode(messages.map((message) => message.reasoning?.trim() ?? '').filter(Boolean).join('\n\n')) : '',
			engine: options.engine ? words.engine(timingsOf(turn), tools) : '',
			files: messages.flatMap((message) => message.extra ?? [])
		};
		// An answer that failed before its first word.
		if (!part.text && !part.thinking && !part.files.length) continue;
		if (model && !models.includes(name)) models.push(name);
		parts.push(part);
	}
	return { title: conversation.name.trim() || words.untitled, about: words.about(conversation.updated_at, models.join(', ')), parts };
}

export const isImage = (file: Attachment): boolean => file.type === 'image' && Boolean(file.attachment);
