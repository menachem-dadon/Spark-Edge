// Reads a streamed chat answer from the engine (/v1/chat/completions with stream: true, server-sent events).
// The engine sends OpenAI-style chunks: text in choices[0].delta.content, thinking in delta.reasoning_content,
// tool calls in delta.tool_calls, and the speed numbers (timings) in the last chunk, then "data: [DONE]".

export interface Timings {
	prompt_n?: number;
	prompt_ms?: number;
	prompt_per_second?: number;
	predicted_n?: number;
	predicted_ms?: number;
	predicted_per_second?: number;
	cache_n?: number;
	// Added by the UI from the live paging numbers: bytes read from the drive for this answer, and the share
	// of expert reads that the memory cache served.
	drive_bytes?: number;
	expert_hit_rate?: number;
}

export interface ToolCallDelta {
	index: number;
	id?: string;
	type?: string;
	function?: { name?: string; arguments?: string };
}

export type StreamEvent =
	| { type: 'delta'; content: string; reasoning: string; toolCalls: ToolCallDelta[] }
	| { type: 'meta'; id?: string; model?: string }
	// How much of the question the engine has read: total tokens, tokens taken from the cache, tokens read so far.
	| { type: 'progress'; total: number; cache: number; processed: number }
	| { type: 'done'; finishReason: string | null; timings?: Timings; usage?: Record<string, number> }
	| { type: 'error'; message: string; code?: string; status?: number };

// One server-sent event: its name (empty for the default "message") and its data lines joined.
export interface SseMessage {
	event: string;
	data: string;
	id?: string;
}

// Splits text chunks into server-sent events. Lines may end with \n or \r\n, and a chunk may stop anywhere.
export async function* readSse(chunks: AsyncIterable<string>): AsyncGenerator<SseMessage> {
	let buffer = '';
	let event = '';
	let data: string[] = [];
	let id: string | undefined;
	const flush = function* (): Generator<SseMessage> {
		if (data.length > 0) yield { event, data: data.join('\n'), id };
		event = '';
		data = [];
	};
	for await (const chunk of chunks) {
		buffer += chunk;
		let end: number;
		while ((end = buffer.indexOf('\n')) >= 0) {
			const line = buffer.slice(0, end).replace(/\r$/, '');
			buffer = buffer.slice(end + 1);
			if (line === '') {
				yield* flush();
				continue;
			}
			if (line.startsWith(':')) continue;
			const colon = line.indexOf(':');
			const field = colon < 0 ? line : line.slice(0, colon);
			const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
			if (field === 'data') data.push(value);
			else if (field === 'event') event = value;
			else if (field === 'id') id = value;
		}
	}
	const last = buffer.replace(/\r$/, '');
	if (last.startsWith('data:')) data.push(last.slice(5).replace(/^ /, ''));
	yield* flush();
}

// The text of a fetch body, chunk by chunk.
export async function* textChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			yield decoder.decode(value, { stream: true });
		}
		const rest = decoder.decode();
		if (rest) yield rest;
	} finally {
		reader.releaseLock();
	}
}

interface Chunk {
	id?: string;
	model?: string;
	choices?: { delta?: { content?: string | null; reasoning_content?: string | null; tool_calls?: ToolCallDelta[] }; finish_reason?: string | null }[];
	timings?: Timings;
	usage?: Record<string, number>;
	prompt_progress?: { total?: number; cache?: number; processed?: number };
	error?: { message?: string; code?: string | number; type?: string; spark_edge_code?: string };
}

// The chat events in a stream of server-sent events.
export async function* readChat(messages: AsyncIterable<SseMessage>): AsyncGenerator<StreamEvent> {
	let meta = false;
	let finishReason: string | null = null;
	let timings: Timings | undefined;
	let usage: Record<string, number> | undefined;
	for await (const message of messages) {
		if (message.data === '[DONE]') break;
		let chunk: Chunk;
		try {
			chunk = JSON.parse(message.data) as Chunk;
		} catch {
			continue;
		}
		if (message.event === 'error' || chunk.error) {
			const error = chunk.error ?? {};
			yield { type: 'error', message: error.message ?? message.data, code: error.spark_edge_code ?? (error.code === undefined ? undefined : String(error.code)) };
			return;
		}
		if (!meta && (chunk.id || chunk.model)) {
			meta = true;
			yield { type: 'meta', id: chunk.id, model: chunk.model };
		}
		if (chunk.prompt_progress) {
			const progress = chunk.prompt_progress;
			yield { type: 'progress', total: progress.total ?? 0, cache: progress.cache ?? 0, processed: progress.processed ?? 0 };
		}
		const choice = chunk.choices?.[0];
		const delta = choice?.delta;
		const content = delta?.content ?? '';
		const reasoning = delta?.reasoning_content ?? '';
		const toolCalls = delta?.tool_calls ?? [];
		if (content || reasoning || toolCalls.length > 0) yield { type: 'delta', content, reasoning, toolCalls };
		if (choice?.finish_reason) finishReason = choice.finish_reason;
		if (chunk.timings) timings = chunk.timings;
		if (chunk.usage) usage = chunk.usage;
	}
	yield { type: 'done', finishReason, timings, usage };
}

// Joins tool call pieces by their index, as they arrive spread over many chunks.
export function mergeToolCalls(current: ToolCallDelta[], pieces: ToolCallDelta[]): ToolCallDelta[] {
	const result = current.map((call) => ({ ...call, function: { ...call.function } }));
	for (const piece of pieces) {
		const existing = result.find((call) => call.index === piece.index);
		if (!existing) {
			result.push({ ...piece, function: { name: piece.function?.name ?? '', arguments: piece.function?.arguments ?? '' } });
			continue;
		}
		if (piece.id) existing.id = piece.id;
		if (piece.type) existing.type = piece.type;
		existing.function = {
			name: (existing.function?.name ?? '') + (piece.function?.name ?? ''),
			arguments: (existing.function?.arguments ?? '') + (piece.function?.arguments ?? '')
		};
	}
	return result;
}
