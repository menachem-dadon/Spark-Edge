// Files attached to a message (3.12 to 3.18): what kind each one is, and how it is prepared before it is sent.
// Images can be made smaller, PDF files are read as text or turned into page images, text files are read as
// text. Every file the model needs as bytes is stored on the manager first, so the conversation keeps it.
import type { MessageKey, Params } from '$lib/i18n';
import { VOICE_FILE } from '$lib/features/voice/message';
import type { ChatSettings } from './settings';
import type { Attachment, AttachmentKind } from './types';

const TEXT_EXTENSIONS = new Set([
	'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'log', 'html', 'htm', 'css', 'scss',
	'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'svelte', 'vue', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'swift',
	'sh', 'bash', 'ps1', 'bat', 'cmd', 'sql', 'r', 'lua', 'pl', 'tex', 'srt', 'vtt', 'env', 'gitignore', 'dockerfile', 'makefile', 'cmake', 'gradle'
]);

export type FileProblem = 'empty' | 'unreadable' | 'vision' | 'audio' | 'tooLarge';

export interface Capability {
	vision: boolean;
	audio: boolean;
	video: boolean;
}

export const MAX_FILE_BYTES = 64 * 1024 * 1024;

function extension(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot < 0 ? name.toLowerCase() : name.slice(dot + 1).toLowerCase();
}

export function isDocx(file: { name: string }): boolean {
	return extension(file.name) === 'docx';
}

// The kind of a file by its type and name. Text is also recognized by its contents later (no zero bytes).
export function kindOf(file: { name: string; type: string }): AttachmentKind | 'unknown' {
	const type = file.type.toLowerCase();
	if (type.startsWith('image/') && type !== 'image/svg+xml') return 'image';
	if (type.startsWith('audio/')) return 'audio';
	if (type.startsWith('video/')) return 'video';
	if (type === 'application/pdf' || extension(file.name) === 'pdf') return 'pdf';
	if (isDocx(file)) return 'text';
	// The other files of Office have "xml" in their type, but they are zip files.
	if (type.includes('openxmlformats')) return 'unknown';
	if (type.startsWith('text/') || type === 'image/svg+xml' || /json|xml|yaml|javascript|typescript|x-sh|sql/.test(type)) return 'text';
	if (TEXT_EXTENSIONS.has(extension(file.name))) return 'text';
	return 'unknown';
}

// A file the model cannot read, before anything is sent.
export function problemOf(file: { name: string; type: string; size: number }, kind: AttachmentKind | 'unknown', can: Capability): FileProblem | null {
	if (file.size === 0) return 'empty';
	if (file.size > MAX_FILE_BYTES) return 'tooLarge';
	if (kind === 'image' && !can.vision) return 'vision';
	if ((kind === 'audio' || kind === 'video') && !can.audio && !(kind === 'video' && can.video)) return 'audio';
	return null;
}

// Text without zero bytes in its first 8 KB is treated as text, so an unknown file type can still be read.
export async function looksLikeText(file: Blob): Promise<boolean> {
	const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
	return !head.includes(0);
}

// The size of an image after the limit: at most this many megapixels, keeping the shape. 0 keeps it.
export function scaledSize(width: number, height: number, megapixels: number): { width: number; height: number } {
	if (megapixels <= 0 || width * height <= megapixels * 1_000_000) return { width, height };
	const scale = Math.sqrt((megapixels * 1_000_000) / (width * height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function canvasBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string): Promise<Blob> {
	if ('convertToBlob' in canvas) return canvas.convertToBlob({ type });
	return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas'))), type, 0.92));
}

function newCanvas(width: number, height: number): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

// Makes an image smaller when it is above the limit. The orientation from the camera is kept.
async function prepareImage(file: File, megapixels: number): Promise<{ blob: Blob; width: number; height: number }> {
	const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	try {
		const size = scaledSize(bitmap.width, bitmap.height, megapixels);
		if (size.width === bitmap.width && size.height === bitmap.height) return { blob: file, width: bitmap.width, height: bitmap.height };
		const canvas = newCanvas(size.width, size.height);
		canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.width, size.height);
		const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
		return { blob: await canvasBlob(canvas, type), ...size };
	} finally {
		bitmap.close();
	}
}

type Pdf = typeof import('pdfjs-dist');
let pdfjs: Promise<Pdf> | null = null;

// The PDF reader is large, so it loads the first time a PDF is attached.
function loadPdf(): Promise<Pdf> {
	pdfjs ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([library, worker]) => {
		library.GlobalWorkerOptions.workerSrc = worker.default;
		return library;
	});
	return pdfjs;
}

export async function readPdf(file: Blob, asImages: boolean, dpi: number): Promise<{ text: string; pages: Blob[] }> {
	const library = await loadPdf();
	const doc = await library.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
	const texts: string[] = [];
	const pages: Blob[] = [];
	for (let number = 1; number <= doc.numPages; number++) {
		const page = await doc.getPage(number);
		const content = await page.getTextContent();
		texts.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
		if (asImages) {
			const viewport = page.getViewport({ scale: Math.max(36, Math.min(600, dpi)) / 72 });
			const canvas = newCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
			const context = canvas.getContext('2d');
			if (!context) throw new Error('canvas');
			await page.render({ canvas, canvasContext: context, viewport }).promise;
			pages.push(await canvasBlob(canvas, 'image/png'));
		}
	}
	await doc.destroy();
	return { text: texts.join('\n\n').trim(), pages };
}

// The text of a text file or of a Word file. A Word file that cannot be read gives null.
async function textOf(file: File): Promise<string | null> {
	if (!isDocx(file)) return file.text();
	try {
		const { readDocx } = await import('./docx');
		return await readDocx(file);
	} catch {
		return null;
	}
}

export type Upload = (file: Blob, name: string) => Promise<{ id: string }>;

export type Prepared = { attachment: Attachment } | { problem: FileProblem; name: string };

// Prepares one file to be attached: checks it, reads it, and stores what the model needs on the manager.
export async function prepareFile(file: File, settings: Pick<ChatSettings, 'maxImageMegapixels' | 'pdfAsImage' | 'pdfDpi'>, can: Capability, upload: Upload): Promise<Prepared> {
	let kind = kindOf(file);
	if (kind === 'unknown' && file.size > 0 && (await looksLikeText(file))) kind = 'text';
	if (kind === 'unknown') return { problem: 'unreadable', name: file.name };
	const problem = problemOf(file, kind, can);
	if (problem) return { problem, name: file.name };
	const base = { name: file.name, size: file.size, mime: file.type || undefined };
	if (kind === 'text') {
		const text = await textOf(file);
		if (text === null) return { problem: 'unreadable', name: file.name };
		if (!text.trim()) return { problem: 'empty', name: file.name };
		return { attachment: { type: 'text', ...base, text } };
	}
	if (kind === 'image') {
		const image = await prepareImage(file, settings.maxImageMegapixels);
		const stored = await upload(image.blob, file.name);
		return { attachment: { type: 'image', ...base, mime: image.blob.type || file.type, attachment: stored.id, width: image.width, height: image.height } };
	}
	if (kind === 'pdf') {
		const asImages = settings.pdfAsImage && can.vision;
		const read = await readPdf(file, asImages, settings.pdfDpi);
		if (!read.text && !asImages) return { problem: 'empty', name: file.name };
		const stored = await upload(file, file.name);
		const pages: string[] = [];
		for (const [index, page] of read.pages.entries()) pages.push((await upload(page, `${file.name} ${index + 1}.png`)).id);
		return { attachment: { type: 'pdf', ...base, mime: 'application/pdf', attachment: stored.id, text: read.text, ...(pages.length ? { pages } : {}) } };
	}
	const stored = await upload(file, file.name);
	return { attachment: { type: kind, ...base, attachment: stored.id } };
}

// A file for a project, which keeps only its text: PDF, Word, text and code.
export async function readProjectFile(file: File): Promise<{ text: string } | { problem: FileProblem }> {
	let kind = kindOf(file);
	if (kind === 'unknown' && file.size > 0 && (await looksLikeText(file))) kind = 'text';
	const problem = problemOf(file, kind, { vision: true, audio: true, video: true });
	if (problem) return { problem };
	if (kind !== 'text' && kind !== 'pdf') return { problem: 'unreadable' };
	let text: string | null;
	try {
		text = kind === 'pdf' ? (await readPdf(file, false, 0)).text : await textOf(file);
	} catch {
		text = null;
	}
	if (text === null) return { problem: 'unreadable' };
	return text.trim() ? { text } : { problem: 'empty' };
}

// The model reads the names of files, so the names that the app gives are English in every language of the screen.
export const pastedName = (count: number) => `Pasted text ${count}.txt`;
export const listingName = (folder: string) => `Files in the folder ${folder}`;

// The name on the screen: the names of the app in its language, and any other name as it is.
export function shownName(name: string, t: (key: MessageKey, params?: Params) => string): string {
	const count = /^Pasted text (\d+)\.txt$/.exec(name)?.[1];
	if (count) return t('chat.pastedName', { count });
	if (name === VOICE_FILE) return t('voice.message');
	const folder = /^Files in the folder (.+)$/.exec(name)?.[1];
	return folder ? t('mention.listing', { name: folder }) : name;
}

// A long paste becomes a text file, so the box stays readable (3.15).
export function pasteAsFile(text: string, limit: number, name: string): File | null {
	if (limit <= 0 || text.length <= limit) return null;
	return new File([text], name, { type: 'text/plain' });
}
