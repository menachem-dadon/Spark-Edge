// The tools that run in this window: code and math in the closed box, and the files attached to the conversation.
import type { Attachment } from '$lib/features/chat/types';
import { runInSandbox, type RunResult } from './sandbox';

export interface WindowToolContext {
	// The files of the conversation, the newest last.
	files: readonly Attachment[];
	// The math library may be used from code.
	math: boolean;
	// What the model can see and hear.
	vision: boolean;
	audio: boolean;
	signal: AbortSignal;
}

export interface WindowToolResult extends RunResult {
	// Files that go to the model with the result.
	extra?: Attachment[];
}

const PART = 12_000;
const AROUND = 600;
const MAX_MATCHES = 8;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

// The parts of a text around each place where the words appear. Parts that touch become one.
export function partsAround(content: string, search: string): { parts: { from: number; text: string }[]; total: number } {
	const hay = content.toLowerCase();
	const needle = search.toLowerCase();
	const ranges: { from: number; to: number }[] = [];
	let total = 0;
	for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
		total += 1;
		const from = Math.max(0, at - AROUND);
		const to = Math.min(content.length, at + needle.length + AROUND);
		const last = ranges.at(-1);
		if (last && from <= last.to) last.to = to;
		else if (ranges.length < MAX_MATCHES) ranges.push({ from, to });
	}
	return { parts: ranges.map((range) => ({ from: range.from, text: content.slice(range.from, range.to) })), total };
}

export function readAttachment(values: Record<string, unknown>, files: readonly Attachment[], can: { vision: boolean; audio: boolean }): WindowToolResult {
	const wanted = text(values.name).trim().toLowerCase();
	const newest = [...files].reverse();
	const file = newest.find((item) => item.name.toLowerCase() === wanted) ?? (wanted ? newest.find((item) => item.name.toLowerCase().includes(wanted)) : undefined) ?? (files.length === 1 ? files[0] : undefined);
	if (!file) return { text: `There is no attached file with this name. The attached files: ${[...new Set(files.map((item) => item.name))].join(', ')}`, error: true };
	if (file.type !== 'text' && !file.text?.trim()) {
		const readable = file.type === 'audio' ? can.audio : can.vision;
		if (!readable) return { text: `${file.name} has no text, and this model cannot read this type of file.`, error: true };
		return { text: `${file.name} is attached to this result.`, error: false, extra: [file] };
	}
	const content = file.text ?? '';
	const search = text(values.search).trim();
	if (search) {
		const { parts, total } = partsAround(content, search);
		if (total === 0) return { text: `"${search}" was not found in ${file.name} (${content.length} characters).`, error: false };
		return { text: `${file.name}: "${search}" appears ${total} times.\n\n${parts.map((part) => `--- from character ${part.from} ---\n${part.text}`).join('\n\n')}`, error: false };
	}
	const offset = typeof values.offset === 'number' && Number.isFinite(values.offset) ? Math.min(content.length, Math.max(0, Math.floor(values.offset))) : 0;
	const part = content.slice(offset, offset + PART);
	const end = offset + part.length;
	const rest = end < content.length ? `\n\n[Characters ${offset} to ${end} of ${content.length}. For the next part, use offset ${end}.]` : '';
	return { text: `${part}${rest}` || '(empty)', error: false };
}

export async function runWindowTool(name: string, values: Record<string, unknown>, context: WindowToolContext): Promise<WindowToolResult> {
	if (name === 'read_attachment') return readAttachment(values, context.files, context);
	if (name === 'symbolic_math') {
		const math = { expression: text(values.expression).trim(), equations: list(values.equations), variables: list(values.variables) };
		if (!math.expression && math.equations.length === 0) return { text: 'Send an expression or equations.', error: true };
		return runInSandbox({ math, library: true }, context.signal);
	}
	const code = text(values.code);
	if (!code.trim()) return { text: 'Send the code to run.', error: true };
	return runInSandbox({ code, library: context.math && /\bnerdamer\b/.test(code) }, context.signal);
}
