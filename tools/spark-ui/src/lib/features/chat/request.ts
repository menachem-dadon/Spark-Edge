// Builds the request to the engine (/v1/chat/completions) from the messages of a conversation, the same way the
// old UI does, so answers stay the same: attachments become content parts, and only chosen settings are sent.
import type { ChatSettings } from './settings';
import type { Attachment, ChatMessage } from './types';

export type ContentPart =
	| { type: 'text'; text: string }
	| { type: 'image_url'; image_url: { url: string } }
	| { type: 'input_audio'; input_audio: { data: string; format: string } }
	| { type: 'input_video'; input_video: { data: string; format: string } };

export interface ApiMessage {
	role: string;
	content: string | ContentPart[];
	reasoning_content?: string;
	tool_calls?: unknown[];
	tool_call_id?: string;
}

// Reads a stored file as a data URL (data:<mime>;base64,...).
export type FileReader = (id: string) => Promise<string>;

// The thinking budget, in tokens, for each depth. -1 is without a limit.
export const reasoningBudget: Record<string, number> = { low: 512, medium: 2048, high: 8192, max: -1 };

export function attachmentText(label: string, name: string, content: string): string {
	return `\n\n--- ${label}: ${name} ---\n${content}`;
}

function audioFormat(mime: string): string {
	const value = mime.toLowerCase();
	if (value.includes('wav') || value.includes('wave')) return 'wav';
	if (value.includes('mpeg') || value.includes('mp3')) return 'mp3';
	return 'wav';
}

function videoFormat(mime: string): string {
	if (mime.includes('mp4')) return 'mp4';
	if (mime.includes('ogg')) return 'ogg';
	return 'auto';
}

function base64Of(dataUrl: string): string {
	const comma = dataUrl.indexOf(',');
	return comma < 0 ? dataUrl : dataUrl.slice(comma + 1);
}

// The content parts of one message, in the order of the old UI: text files, images, sound, the message text,
// video, then PDF files (as text, or as page images).
export async function contentOf(message: ChatMessage, read: FileReader, vision: boolean): Promise<string | ContentPart[]> {
	const extra = message.extra ?? [];
	if (extra.length === 0) return message.content;
	const parts: ContentPart[] = [];
	const of = (type: Attachment['type']) => extra.filter((item) => item.type === type);
	for (const file of of('text')) parts.push({ type: 'text', text: attachmentText('File', file.name, file.text ?? '') });
	if (vision) for (const image of of('image')) if (image.attachment) parts.push({ type: 'image_url', image_url: { url: await read(image.attachment) } });
	for (const audio of of('audio')) {
		if (audio.attachment) parts.push({ type: 'input_audio', input_audio: { data: base64Of(await read(audio.attachment)), format: audioFormat(audio.mime ?? '') } });
	}
	if (message.content) parts.push({ type: 'text', text: message.content });
	for (const video of of('video')) {
		if (video.attachment) parts.push({ type: 'input_video', input_video: { data: base64Of(await read(video.attachment)), format: videoFormat(video.mime ?? '') } });
	}
	for (const pdf of of('pdf')) {
		if (pdf.pages && pdf.pages.length > 0 && vision) {
			for (const page of pdf.pages) parts.push({ type: 'image_url', image_url: { url: await read(page) } });
		} else {
			parts.push({ type: 'text', text: attachmentText('PDF File', pdf.name, pdf.text ?? '') });
		}
	}
	const only = parts[0];
	if (parts.length === 1 && only?.type === 'text') return only.text;
	return parts;
}

export interface RequestOptions {
	model: string;
	vision: boolean;
	// Asks the model to go on with the last answer instead of writing a new one.
	continueLast?: boolean;
}

// The sampling settings the request sends when they are set.
const sampling = [
	'temperature',
	'top_p',
	'top_k',
	'min_p',
	'repeat_penalty',
	'presence_penalty',
	'frequency_penalty',
	'repeat_last_n',
	'dry_multiplier',
	'dry_base',
	'dry_allowed_length',
	'dry_penalty_last_n',
	'xtc_probability',
	'xtc_threshold',
	'dynatemp_range',
	'dynatemp_exponent'
] as const;

export async function buildRequest(path: readonly ChatMessage[], settings: ChatSettings, options: RequestOptions, read: FileReader): Promise<Record<string, unknown>> {
	const messages: ApiMessage[] = [];
	if (settings.systemPrompt.trim() && !path.some((message) => message.role === 'system')) {
		messages.push({ role: 'system', content: settings.systemPrompt });
	}
	for (const message of path) {
		if (message.role === 'assistant' && !message.content && !message.reasoning && !message.tool_calls?.length && message !== path[path.length - 1]) continue;
		const mapped: ApiMessage = { role: message.role, content: await contentOf(message, read, options.vision) };
		if (message.reasoning && !settings.excludeReasoning) mapped.reasoning_content = message.reasoning;
		if (message.tool_calls?.length) mapped.tool_calls = message.tool_calls;
		if (message.tool_call_id) mapped.tool_call_id = message.tool_call_id;
		messages.push(mapped);
	}
	const body: Record<string, unknown> = {
		messages,
		stream: true,
		return_progress: true,
		sse_ping_interval: 1,
		timings_per_token: true,
		model: options.model,
		reasoning_format: settings.rawOutput ? 'none' : 'auto',
		reasoning_control: true
	};
	if (settings.reasoning !== 'model') {
		const thinking = settings.reasoning !== 'off';
		body.chat_template_kwargs = { enable_thinking: thinking };
		if (thinking) {
			body.reasoning_effort = settings.reasoning;
			body.thinking_budget_tokens = reasoningBudget[settings.reasoning];
		}
	}
	if (options.continueLast) {
		body.continue_final_message = true;
		body.add_generation_prompt = false;
	}
	for (const key of sampling) if (settings[key] !== null) body[key] = settings[key];
	// The engine names this one "typical_p" in a request, and "typ_p" only in the order of the samplers.
	if (settings.typ_p !== null) body.typical_p = settings.typ_p;
	if (settings.max_tokens !== null) body.max_tokens = settings.max_tokens > 0 ? settings.max_tokens : -1;
	if (settings.samplers.trim()) body.samplers = settings.samplers.split(';').map((item) => item.trim()).filter(Boolean);
	if (settings.backend_sampling) body.backend_sampling = true;
	const custom = parseCustom(settings.customJson);
	if (custom) Object.assign(body, custom);
	return body;
}

// After an answer, the engine can read the whole conversation ahead, so the next message starts faster
// (the "prepare the cache" setting). Nothing is written: n_predict is 0.
export async function buildPreEncode(path: readonly ChatMessage[], settings: ChatSettings, options: RequestOptions, read: FileReader): Promise<Record<string, unknown>> {
	const full = await buildRequest(path, settings, options, read);
	return { messages: full.messages, model: options.model, n_predict: 0, stream: false };
}

// The extra request fields, or null when the text is empty or not a JSON object.
export function parseCustom(text: string): Record<string, unknown> | null {
	if (!text.trim()) return null;
	try {
		const value: unknown = JSON.parse(text);
		return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
