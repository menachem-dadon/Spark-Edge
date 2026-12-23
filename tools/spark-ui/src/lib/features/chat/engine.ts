// The chat routes of the engine, reached through the manager: an answer, resuming an answer after a reload,
// stopping one, ending the thinking early, and what a loaded model can do.
import { ApiError, errorFromBody } from '$lib/api/client';
import { readReasoningCapabilities, type ReasoningCapabilities, type ReasoningClock } from './reasoning';

export interface StreamSession {
	conversation_id: string;
	is_done: boolean;
	total_bytes: number;
	started_at: number;
	completed_at: number;
}

export interface ModelProps {
	contextSize: number;
	reasoning: ReasoningCapabilities;
	vision: boolean;
	audio: boolean;
	// The values the engine uses when a request does not set them: the ones the model file recommends, or its own.
	defaults: ModelDefaults;
}

export const defaultKeys = ['temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'frequency_penalty'] as const;
export type ModelDefaults = Partial<Record<(typeof defaultKeys)[number], number>>;

export function readDefaults(params: unknown): ModelDefaults {
	const result: ModelDefaults = {};
	if (!params || typeof params !== 'object') return result;
	for (const key of defaultKeys) {
		const value = (params as Record<string, unknown>)[key];
		if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
	}
	return result;
}

async function failure(response: Response): Promise<ApiError> {
	const body: unknown = await response.json().catch(() => null);
	return errorFromBody(response.status, body, response.statusText);
}

// The manager refuses a request with this header when its model does not run, instead of loading it. A model loads only when the
// user chose it, or as the default model of the settings, and both ask for the load themselves.
export const runningOnly = { 'X-Spark-Autoload': 'never' } as const;

// Starts an answer. The conversation id is the opt-in for the engine's replay buffer, so a reload can come back.
export async function startAnswer(body: Record<string, unknown>, conversation: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
	const response = await fetch('/v1/chat/completions', {
		method: 'POST',
		body: JSON.stringify(body),
		headers: { 'Content-Type': 'application/json', 'X-Conversation-Id': conversation, ...runningOnly },
		signal
	});
	if (!response.ok || !response.body) throw await failure(response);
	return response.body;
}

// The answers the engine still has for these conversations, finished or not.
export async function lookupStreams(ids: readonly string[]): Promise<StreamSession[]> {
	if (ids.length === 0) return [];
	const response = await fetch('/v1/streams/lookup', { method: 'POST', body: JSON.stringify({ conversation_ids: ids }), headers: { 'Content-Type': 'application/json' } });
	if (!response.ok) return [];
	const body: unknown = await response.json().catch(() => []);
	return Array.isArray(body) ? (body as StreamSession[]) : [];
}

// The whole answer from its first byte, then the rest as it is written. null when the engine no longer has it.
export async function replayStream(id: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
	const response = await fetch('/v1/stream?conv_id=' + encodeURIComponent(id) + '&from=0', { signal });
	if (!response.ok || !response.body) return null;
	return response.body;
}

// The user's Stop: the engine stops writing and forgets the answer. A failure here is not shown: the answer
// already stopped in this window.
export async function stopStream(id: string): Promise<void> {
	try {
		await fetch('/v1/stream?conv_id=' + encodeURIComponent(id), { method: 'DELETE' });
	} catch {
		// The engine stops by itself when nobody reads the answer.
	}
}

// Asks the model to stop thinking and write the answer now.
export async function endThinking(completionId: string, model: string): Promise<boolean> {
	try {
		const response = await fetch('/v1/chat/completions/control', { method: 'POST', body: JSON.stringify({ action: 'reasoning_end', id: completionId, model }), headers: { 'Content-Type': 'application/json' } });
		const body = (await response.json().catch(() => null)) as { success?: boolean } | null;
		return response.ok && body?.success === true;
	} catch {
		return false;
	}
}

// A text that the program asks for while the user waits, such as a summary. It has no id for a replay, so it ends with its window.
export async function startWork(body: Record<string, unknown>, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
	const response = await fetch('/v1/chat/completions', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...runningOnly }, signal });
	if (!response.ok || !response.body) throw await failure(response);
	return response.body;
}

// How many tokens the engine reads for this request, counted by the model itself. null: the model does not run, or does not say.
export async function countTokens(body: Record<string, unknown>, signal?: AbortSignal): Promise<number | null> {
	const { model, messages, tools, tool_choice, chat_template_kwargs, reasoning_effort } = body;
	try {
		const response = await fetch('/v1/chat/completions/input_tokens', { method: 'POST', body: JSON.stringify({ model, messages, tools, tool_choice, chat_template_kwargs, reasoning_effort }), headers: { 'Content-Type': 'application/json', ...runningOnly }, signal });
		if (!response.ok) return null;
		const { input_tokens } = (await response.json()) as { input_tokens?: unknown };
		return typeof input_tokens === 'number' && input_tokens > 0 ? input_tokens : null;
	} catch {
		return null;
	}
}

// After an answer, the engine reads the conversation ahead, so the next message starts faster. Errors are quiet.
export async function preEncode(body: Record<string, unknown>, signal: AbortSignal): Promise<void> {
	try {
		await fetch('/v1/chat/completions', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Spark-Priority': 'background', ...runningOnly }, signal });
	} catch {
		// Only a speed-up.
	}
}

const props = new Map<string, ModelProps>();
// The models to ask again. The last answer serves until the new one comes.
const stale = new Set<string>();

// What a loaded model can do. autoload=false: asking must not load a model. null when the model never answered.
export async function modelProps(model: string): Promise<ModelProps | null> {
	const known = lastProps(model);
	if (propsKnown(model)) return known;
	try {
		const response = await fetch('/props?' + new URLSearchParams({ model, autoload: 'false' }).toString());
		if (!response.ok) return known;
		const body = (await response.json()) as { default_generation_settings?: { n_ctx?: number; params?: unknown }; modalities?: { vision?: boolean; audio?: boolean }; chat_template_caps?: unknown };
		const settings = body.default_generation_settings;
		const result = { contextSize: settings?.n_ctx ?? 0, vision: body.modalities?.vision === true, audio: body.modalities?.audio === true, defaults: readDefaults(settings?.params), reasoning: readReasoningCapabilities(body.chat_template_caps) };
		props.set(model, result);
		stale.delete(model);
		return result;
	} catch {
		return known;
	}
}

export function lastProps(model: string): ModelProps | null {
	return props.get(model) ?? null;
}

// False when the model did not answer yet, or not since it was loaded again.
export function propsKnown(model: string): boolean {
	return props.has(model) && !stale.has(model);
}

// A model loaded again may have another context size.
export function forgetProps(model: string): void {
	stale.add(model);
}

// The answers this window started and did not see end, so a reload can look for them (3.4).
const PENDING = 'spark-ui.pending-answers';

export interface PendingAnswer {
	conversation: string;
	message: string;
	model: string;
	started: number;
	// How much of the message was there before a "Continue": the engine replays only what came after it.
	kept?: number;
	// The answer is at its tools: the message asked for them, and the engine is not writing.
	tools?: boolean;
	reasoningSeconds?: number;
	reasoningClock?: ReasoningClock;
}

export function pendingAnswers(storage: Storage | undefined = globalThis.localStorage): PendingAnswer[] {
	try {
		const value: unknown = JSON.parse(storage?.getItem(PENDING) ?? '[]');
		return Array.isArray(value) ? (value as PendingAnswer[]).filter((item) => typeof item?.conversation === 'string' && typeof item.message === 'string') : [];
	} catch {
		return [];
	}
}

export function rememberAnswer(answer: PendingAnswer, storage: Storage | undefined = globalThis.localStorage): void {
	try {
		const list = pendingAnswers(storage).filter((item) => item.conversation !== answer.conversation);
		storage?.setItem(PENDING, JSON.stringify([...list, answer].slice(-20)));
	} catch {
		// Without storage, a reload cannot come back to the answer; the saved part stays.
	}
}

export function forgetAnswer(conversation: string, storage: Storage | undefined = globalThis.localStorage): void {
	try {
		storage?.setItem(PENDING, JSON.stringify(pendingAnswers(storage).filter((item) => item.conversation !== conversation)));
	} catch {
		// Nothing to forget.
	}
}
