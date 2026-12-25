// Conversations in a file, for a backup or another computer (3.30). Our file is text with one JSON record in a line: a header,
// then each attached file once, then the conversations that use it. A backup of the program also has the prompts of the library, the
// sampling profiles, and the projects with their files. Files of the llama.cpp interface can be read too: JSON,
// JSON lines, or a zip of them. The kind comes from the contents, so the name of the file does not matter.
import { api, ApiError, attachmentUrl } from '$lib/api/client';
import { blobOf, mapConversation, placeFiles, type OldConversation, type OldMessage, type PendingFile } from './import';
import { newId } from './tree';
import { unzip, ZipError } from './zip';
import type { ProjectContent } from '$lib/features/projects/types';
import type { Prompt, PromptInput } from '$lib/features/prompts/types';
import type { ModelSampling, SamplingProfile } from '$lib/features/sampling/values';
import type { Attachment, Conversation } from './types';

const FORMAT = 'spark-edge-conversations';
const VERSION = 1;
// The most that the files in a zip may take after they are unpacked.
const MOST_BYTES = 2 * 1024 * 1024 * 1024;

type Kept = Omit<Conversation, 'revision'>;

export interface TransferItem {
	conversation: Kept;
	files: PendingFile[];
	// Attached files that the file does not have.
	missing: number;
}

// A sampling profile of the user, or what the user saved for one model, by the key of its file.
export type SamplingContent = { key: null; profile: SamplingProfile } | { key: string; profile: ModelSampling };

// What a file has.
export interface Transfer {
	items: TransferItem[];
	prompts: Prompt[];
	projects: ProjectContent[];
	sampling: SamplingContent[];
}

export interface TransferResult {
	done: number;
	failed: number;
	missing: number;
}

export class TransferError extends Error {}

type Progress = (done: number, total: number) => void;

function fileIds(extra: Attachment): string[] {
	return [...(extra.attachment ? [extra.attachment] : []), ...(extra.pages ?? [])];
}

async function dataUrlOf(blob: Blob, mime: string): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let binary = '';
	// In parts: one call cannot take a whole large file as its parameters.
	for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return `data:${mime};base64,${btoa(binary)}`;
}

// Reads the conversations from the manager and puts them in one file.
export async function exportConversations(ids: readonly string[], onProgress: Progress, signal?: AbortSignal): Promise<{ blob: Blob } & TransferResult> {
	const parts: string[] = [JSON.stringify({ type: FORMAT, version: VERSION }) + '\n'];
	const written = new Set<string>();
	const gone = new Set<string>();
	const result: TransferResult = { done: 0, failed: 0, missing: 0 };
	for (const [index, id] of ids.entries()) {
		signal?.throwIfAborted();
		onProgress(index, ids.length);
		let conversation: Kept;
		try {
			const { revision: _, ...kept } = await api.getConversation(id);
			conversation = kept;
		} catch {
			result.failed += 1;
			continue;
		}
		for (const extra of conversation.messages.flatMap((message) => message.extra ?? [])) {
			for (const file of fileIds(extra)) {
				if (written.has(file) || gone.has(file)) continue;
				signal?.throwIfAborted();
				const response = await fetch(attachmentUrl(file), { signal });
				if (!response.ok) {
					gone.add(file);
					continue;
				}
				const blob = await response.blob();
				const mime = file === extra.attachment && extra.mime ? extra.mime : blob.type || 'application/octet-stream';
				parts.push(JSON.stringify({ type: 'file', id: file, name: extra.name, data: await dataUrlOf(blob, mime) }) + '\n');
				written.add(file);
			}
		}
		parts.push(JSON.stringify({ type: 'conversation', conversation }) + '\n');
		result.done += 1;
	}
	onProgress(ids.length, ids.length);
	return { blob: new Blob(parts, { type: 'application/x-ndjson' }), ...result, missing: gone.size };
}

// The lines of a file, without reading all of it into one text: one text cannot hold more than about 500 MB.
async function* linesOf(file: Blob): AsyncGenerator<string> {
	const reader = file.stream().getReader();
	const decoder = new TextDecoder();
	let rest: string[] = [];
	for (;;) {
		const { done, value } = await reader.read();
		const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
		const pieces = text.split('\n');
		for (const [index, piece] of pieces.entries()) {
			rest.push(piece);
			if (index < pieces.length - 1) {
				yield rest.join('');
				rest = [];
			}
		}
		if (done) break;
	}
	yield rest.join('');
}

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function parse(line: string): Record<string, unknown> | null {
	try {
		return record(JSON.parse(line));
	} catch {
		return null;
	}
}

// A conversation from our file, with the files it uses. Their old ids go away, as this computer gives them new ones.
function ownItem(conversation: Kept, files: ReadonlyMap<string, { name: string; data: string }>): TransferItem {
	const item: TransferItem = { conversation, files: [], missing: 0 };
	for (const message of conversation.messages) {
		for (const [index, extra] of (message.extra ?? []).entries()) {
			const add = (id: string, page?: number) => {
				const file = files.get(id);
				if (file) item.files.push({ message: message.id, index, page, name: page === undefined ? extra.name : `${extra.name} ${page + 1}`, mime: /^data:([^;,]+)/.exec(file.data)?.[1] ?? '', dataUrl: file.data });
				else item.missing += 1;
			};
			if (extra.attachment) add(extra.attachment);
			extra.pages?.forEach((id, page) => add(id, page));
			delete extra.attachment;
			if (extra.pages) extra.pages = [];
		}
	}
	return item;
}

function isConversation(value: unknown): value is Kept {
	const item = record(value);
	return item !== null && typeof item.id === 'string' && Array.isArray(item.messages) && item.messages.every((message) => typeof record(message)?.id === 'string' && typeof record(message)?.role === 'string');
}

function isPrompt(value: unknown): value is Prompt {
	const item = record(value);
	return item !== null && ['id', 'name', 'shortcut', 'kind', 'text'].every((key) => typeof item[key] === 'string');
}

function isProject(value: unknown): value is ProjectContent {
	const item = record(value);
	return item !== null && ['id', 'name', 'instructions', 'model'].every((key) => typeof item[key] === 'string') && Array.isArray(item.files) && item.files.every((file) => typeof record(file)?.name === 'string' && typeof record(file)?.text === 'string');
}

// A conversation of the llama.cpp interface. Its tool calls are an array in a file and a text in its database.
function oldItem(conv: unknown, messages: readonly unknown[]): TransferItem | null {
	const old = record(conv);
	if (!old || typeof old.id !== 'string') return null;
	const kept = messages
		.map(record)
		.filter((message) => message !== null)
		.map((message) => ({ ...message, ...(message.toolCalls !== undefined && typeof message.toolCalls !== 'string' ? { toolCalls: JSON.stringify(message.toolCalls) } : {}) }));
	return { ...mapConversation(old as unknown as OldConversation, kept as unknown as OldMessage[]), missing: 0 };
}

// Null is the name of what the user changed in the profile of a maker.
function isSampling(value: unknown): boolean {
	const profile = record(value);
	return Boolean(profile && (profile.name === null || typeof profile.name === 'string') && record(profile.values));
}

async function readLines(file: Blob): Promise<Transfer> {
	const files = new Map<string, { name: string; data: string }>();
	const result: TransferItem[] = [];
	const prompts: Prompt[] = [];
	const projects: ProjectContent[] = [];
	const sampling: SamplingContent[] = [];
	let own = false;
	let session: { conv: unknown; messages: unknown[] } | null = null;
	const close = () => {
		const item = session && oldItem(session.conv, session.messages);
		if (item) result.push(item);
		session = null;
	};
	for await (const line of linesOf(file)) {
		if (!line.trim()) continue;
		const item = parse(line);
		if (!item) throw new TransferError('line');
		if (item.type === FORMAT) own = true;
		else if (own && item.type === 'file' && typeof item.id === 'string' && typeof item.data === 'string') files.set(item.id, { name: String(item.name ?? ''), data: item.data });
		else if (own && item.type === 'conversation' && isConversation(item.conversation)) result.push(ownItem(item.conversation, files));
		else if (own && item.type === 'prompt' && isPrompt(item.prompt)) prompts.push(item.prompt);
		else if (own && item.type === 'project' && isProject(item.project)) projects.push(item.project);
		else if (own && item.type === 'sampling-profile' && isSampling(item.profile)) sampling.push({ key: null, profile: item.profile as SamplingProfile });
		else if (own && item.type === 'model-sampling' && typeof item.key === 'string' && item.key && isSampling(item.profile)) sampling.push({ key: item.key, profile: item.profile as ModelSampling });
		else if (item.type === 'session') {
			close();
			const { type: _, harness: __, ...conv } = item;
			session = { conv, messages: [] };
		} else if (item.type === 'message' && session) (session as { messages: unknown[] }).messages.push(item.message);
	}
	close();
	return { items: result, prompts, projects, sampling };
}

// The conversations and the prompts in a file that the user chose. Without any of them it is some other file.
export async function readTransfer(file: Blob): Promise<Transfer> {
	try {
		const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
		if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) {
			const entries = await unzip(new Uint8Array(await file.arrayBuffer()), { only: (name) => name.toLowerCase().endsWith('.jsonl'), limit: MOST_BYTES });
			const lists = await Promise.all(entries.map((entry) => readLines(entry.blob)));
			return { items: lists.flatMap((list) => list.items), prompts: lists.flatMap((list) => list.prompts), projects: lists.flatMap((list) => list.projects), sampling: lists.flatMap((list) => list.sampling) };
		}
		const first = parse((await linesOf(file).next()).value ?? '');
		if (first && (first.type === FORMAT || first.type === 'session')) return await readLines(file);
		// The first format of the llama.cpp interface: one conversation, or a list of them.
		const whole: unknown = JSON.parse(await file.text());
		const list = Array.isArray(whole) ? whole : [whole];
		return { items: list.map((item) => oldItem(record(item)?.conv, Array.isArray(record(item)?.messages) ? (record(item)?.messages as unknown[]) : [])).filter((item) => item !== null), prompts: [], projects: [], sampling: [] };
	} catch (reason) {
		if (reason instanceof TransferError || reason instanceof ZipError || reason instanceof SyntaxError) return { items: [], prompts: [], projects: [], sampling: [] };
		throw reason;
	}
}

// Adds projects with their instructions and files, before the conversations that belong to them. One that is there already stays.
export async function importProjects(projects: readonly ProjectContent[]): Promise<{ done: number; skipped: number; failed: number }> {
	const result = { done: 0, skipped: 0, failed: 0 };
	for (const { id, name, instructions, model, files, created_at, updated_at } of projects) {
		try {
			await api.createProject({ id, name, instructions, model, files, created_at, updated_at });
			result.done += 1;
		} catch (reason) {
			if (reason instanceof ApiError && reason.status === 409) result.skipped += 1;
			else result.failed += 1;
		}
	}
	return result;
}

// Adds the chosen conversations to the list. One that is already there comes in as a copy, so nothing is overwritten.
export async function importConversations(items: readonly TransferItem[], taken: ReadonlySet<string>, onProgress: Progress, signal?: AbortSignal): Promise<TransferResult> {
	const result: TransferResult = { done: 0, failed: 0, missing: 0 };
	// A file that several conversations use is stored once.
	const stored = new Map<string, string>();
	for (const [index, item] of items.entries()) {
		signal?.throwIfAborted();
		onProgress(index, items.length);
		try {
			const ids: string[] = [];
			for (const file of item.files) {
				let id = stored.get(file.dataUrl);
				if (id === undefined) {
					id = (await api.uploadAttachment(blobOf(file.dataUrl), file.name)).id;
					stored.set(file.dataUrl, id);
				}
				ids.push(id);
			}
			placeFiles(item.conversation, item.files, ids);
			const copy = taken.has(item.conversation.id);
			await api.createConversation(copy ? { ...item.conversation, id: newId() } : item.conversation);
			result.done += 1;
			result.missing += item.missing;
		} catch {
			result.failed += 1;
		}
	}
	onProgress(items.length, items.length);
	return result;
}

// Adds prompts to the library. One whose shortcut is taken, or that is there already, is left out.
export async function importPrompts(prompts: readonly Prompt[]): Promise<{ done: number; skipped: number; failed: number }> {
	const result = { done: 0, skipped: 0, failed: 0 };
	for (const { id, name, shortcut, kind, text, example, created_at } of prompts) {
		try {
			const input: PromptInput & Partial<Prompt> = { id, name, shortcut, kind, text, example, created_at };
			await api.createPrompt(input);
			result.done += 1;
		} catch (reason) {
			if (reason instanceof ApiError && (reason.status === 409 || reason.status === 422)) result.skipped += 1;
			else result.failed += 1;
		}
	}
	return result;
}

// Adds the sampling profiles, before the conversations that use them. A name that is taken, or a model that has something saved
// already, stays as it is here.
export async function importSampling(sampling: readonly SamplingContent[]): Promise<{ done: number; skipped: number; failed: number }> {
	const result = { done: 0, skipped: 0, failed: 0 };
	for (const { key, profile } of sampling) {
		try {
			await (key === null ? api.createSampling(profile) : api.restoreModelSampling(key, { own: profile.own, name: profile.name, values: profile.values }));
			result.done += 1;
		} catch (reason) {
			if (reason instanceof ApiError && (reason.status === 409 || reason.status === 422)) result.skipped += 1;
			else result.failed += 1;
		}
	}
	return result;
}
