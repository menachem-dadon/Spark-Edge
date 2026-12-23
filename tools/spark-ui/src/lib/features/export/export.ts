// Saves conversations as files to read, print or edit (15.18): Markdown, PDF or Word. The conversations come from the manager one at a
// time, so many of them do not fill the memory.
import { api, ApiError, attachmentUrl } from '$lib/api/client';
import { fileStem, saveFile } from '$lib/files';
import { diagramOf } from '$lib/features/chat/mermaid';
import { describe, isImage, type ExportFormat, type ExportOptions, type ExportWords } from './document';
import type { Attachment } from '$lib/features/chat/types';
import type { Picture } from './to-docx';
import { freeName, zipFiles, type ZipEntry } from './zip-writer';

export type ExportTarget = { kind: 'conversation' | 'project'; id: string } | { kind: 'all' };

export interface ExportItem {
	id: string;
	// The folder of its project in the zip. Empty: no project.
	folder: string;
}

export interface ExportJob {
	format: ExportFormat;
	options: ExportOptions;
	words: ExportWords;
	items: readonly ExportItem[];
	// One conversation is a file of its own. A project and everything are one zip, or one PDF file.
	single: boolean;
	// The name of the file, when it is not of one conversation.
	name: string;
	userMarkdown: boolean;
}

export interface ExportResult {
	name: string;
	// Only the manager knows the full path of a file that it saved.
	path?: string;
	done: number;
	// Conversations and attached files that could not be read.
	failed: number;
	missing: number;
	// The print window of the browser opened, as this computer cannot make the PDF by itself.
	printed?: boolean;
}

const FONT = '"Segoe UI", Arial, sans-serif';

export async function drawDiagram(source: string): Promise<string | null> {
	const result = await diagramOf(source, 'default', FONT);
	return 'svg' in result ? result.svg : null;
}

async function pictureOf(image: CanvasImageSource, width: number, height: number, scale = 1): Promise<Picture | null> {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const context = canvas.getContext('2d');
	if (!context) return null;
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	const data = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
	return data && { data, extension: 'png', width, height };
}

// Word shows a drawing (SVG) only in new versions, so it gets a picture of it.
export async function pictureOfSvg(svg: string): Promise<Picture | null> {
	let address = '';
	try {
		const element = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg');
		const [, , width = 0, height = 0] = (element?.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
		if (!element || !(width > 0) || !(height > 0)) return null;
		element.setAttribute('width', String(width));
		element.setAttribute('height', String(height));
		const image = new Image();
		image.src = address = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(element)], { type: 'image/svg+xml' }));
		await image.decode();
		// Twice the size, so it is sharp on paper. A canvas has a limit.
		return await pictureOf(image, width, height, Math.min(2, 8000 / width, 8000 / height));
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(address);
	}
}

async function pictureOfFile(blob: Blob): Promise<Picture | null> {
	try {
		const image = await createImageBitmap(blob);
		const { width, height } = image;
		const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif' } as const)[blob.type];
		const picture = extension ? { data: blob, extension, width, height } : await pictureOf(image, width, height);
		image.close();
		return picture;
	} catch {
		return null;
	}
}

// Opens the print window of the browser for a page, where the user can choose to save it as PDF.
async function printPage(html: string): Promise<void> {
	const frame = document.createElement('iframe');
	// No scripts. The pictures of the conversations need the address of the app.
	frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
	frame.setAttribute('aria-hidden', 'true');
	frame.style.cssText = 'position:fixed;inset:0;width:0;height:0;border:0;visibility:hidden';
	frame.srcdoc = html;
	const loaded = new Promise((resolve) => (frame.onload = resolve));
	document.body.append(frame);
	await loaded;
	frame.contentWindow?.addEventListener('afterprint', () => setTimeout(() => frame.remove()));
	frame.contentWindow?.print();
}

export async function runExport(job: ExportJob, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<ExportResult> {
	const { format, options, words, items, single, userMarkdown } = job;
	const result: ExportResult = { name: job.name, done: 0, failed: 0, missing: 0 };
	const entries: ZipEntry[] = [];
	const folders = new Map<string, Set<string>>();
	const articles: string[] = [];
	const { toDocx } = format === 'docx' ? await import('./to-docx') : { toDocx: null };
	const { conversationHtml, pageHtml } = await import('./to-html');
	const { toMarkdown } = await import('./to-markdown');

	const read = async (file: Attachment): Promise<Blob | null> => {
		if (file.text !== undefined && !file.attachment) return new Blob([file.text], { type: 'text/plain' });
		const response = file.attachment ? await fetch(attachmentUrl(file.attachment), { signal }) : null;
		if (response?.ok) return response.blob();
		result.missing += 1;
		return null;
	};

	for (const [index, item] of items.entries()) {
		signal.throwIfAborted();
		onProgress(index, items.length);
		let conversation;
		try {
			conversation = await api.getConversation(item.id);
		} catch {
			result.failed += 1;
			continue;
		}
		const document = describe(conversation, options, words);
		if (single) result.name = document.title;
		result.done += 1;
		if (format === 'pdf') {
			articles.push(await conversationHtml(document, words, { direction: options.direction, files: options.files, userMarkdown, draw: drawDiagram }));
			continue;
		}
		const folder = item.folder ? `${fileStem(item.folder)}/` : '';
		const taken = folders.get(folder) ?? new Set<string>();
		folders.set(folder, taken);
		const stem = freeName(taken, fileStem(document.title));
		if (format === 'docx' && toDocx) {
			const picture = async (file: Attachment) => {
				const blob = await read(file);
				return blob && pictureOfFile(blob);
			};
			const drawing = async (source: string) => {
				const svg = await drawDiagram(source);
				return svg ? pictureOfSvg(svg) : null;
			};
			entries.push({ name: `${folder}${stem}.docx`, data: await toDocx(document, words, { direction: options.direction, files: options.files, userMarkdown, picture, drawing }, signal) });
			continue;
		}
		const places = new Map<Attachment, string>();
		const names = new Set<string>();
		for (const file of options.files ? document.parts.flatMap((part) => part.files) : []) {
			const blob = await read(file);
			if (!blob) continue;
			const dot = file.name.lastIndexOf('.');
			const extension = dot > 0 ? file.name.slice(dot).replace(/[^.\p{L}\p{N}]/gu, '').slice(0, 12) : isImage(file) ? `.${(blob.type.split('/')[1] ?? 'png').replace(/\W.*/, '')}` : '';
			const place = `${stem} files/${freeName(names, fileStem(dot > 0 ? file.name.slice(0, dot) : file.name), extension)}`;
			places.set(file, place);
			entries.push({ name: folder + place, data: blob });
		}
		entries.push({ name: `${folder}${stem}.md`, data: toMarkdown(document, words, (file) => places.get(file)) });
	}
	signal.throwIfAborted();
	onProgress(items.length, items.length);
	if (!result.done) return result;
	const stem = fileStem(result.name);
	if (format === 'pdf') {
		const html = pageHtml(result.name, articles, words);
		try {
			const saved = await api.exportPdf(stem, html, signal);
			return { ...result, name: saved.name, path: saved.path };
		} catch (reason) {
			if (!(reason instanceof ApiError) || reason.code !== 'pdf_unavailable') throw reason;
			await printPage(html);
			return { ...result, printed: true };
		}
	}
	const only = single && entries.length === 1 ? entries[0] : undefined;
	result.name = only ? `${stem}.${format}` : `${stem}.zip`;
	const data = only ? only.data : await zipFiles(entries, 'application/zip', signal);
	signal.throwIfAborted();
	saveFile(data, result.name);
	return result;
}
