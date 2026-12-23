// An answer while it is written: what the engine does now, and how its stream goes into the message. The chat and the
// comparison of two models share it.
import { ApiError } from '$lib/api/client';
import type { LiveState } from '$lib/state/live.svelte';
import { mergeToolCalls, type StreamEvent } from './stream';
import type { ChatMessage } from './types';

// "tools": a tool runs. "approval": a tool waits for the user. "limit": the answer used tools as many times as the setting allows.
// "compacting": the model summarizes the old part of the conversation.
export type Phase = 'waiting' | 'reading' | 'thinking' | 'writing' | 'tools' | 'approval' | 'limit' | 'compacting';

export interface Running {
	message: string;
	model: string;
	phase: Phase;
	// How much of the question the engine has read, 0 to 1, and the tokens behind it (without the cached part).
	progress: number;
	done: number;
	total: number;
	// All the tokens of the question, with the cached part.
	prompt: number;
	// Pieces of the answer so far; the engine sends about one token in each.
	tokens: number;
	started: number;
	thinkingSince?: number;
	controller: AbortController;
	// The paging counter of the model when the answer started, to tell how much this answer read from the drive.
	driveStart: number | null;
	resumed: boolean;
	// The tool that runs now, or waits for the user.
	tool: string;
	// How many times this answer used tools, for the card that asks whether to go on.
	rounds: number;
	// Another window writes this answer, and this one only shows it.
	watching: boolean;
	// Stops only the summary, and the answer goes on without it.
	compacting?: AbortController;
	// A conversation larger than the context is summarized in parts.
	part: number;
	parts: number;
	// The engine refused the question because it does not fit in the context.
	overflow: boolean;
	// A summary failed or was stopped, so this answer does not ask for one again.
	noSummary: boolean;
}

export function newRunning(values: Pick<Running, 'message' | 'model'> & Partial<Running>): Running {
	return { phase: 'waiting', progress: 0, done: 0, total: 0, prompt: 0, tokens: 0, started: Date.now(), controller: new AbortController(), driveStart: null, resumed: false, tool: '', rounds: 0, watching: false, part: 1, parts: 1, overflow: false, noSummary: false, ...values };
}

// Puts one event of the stream in the message. An error of the engine comes back to the caller.
export function applyEvent(message: ChatMessage, running: Running | undefined, event: StreamEvent): ApiError | null {
	const now = Date.now();
	switch (event.type) {
		case 'meta':
			if (event.id) message.completion_id = event.id;
			if (event.model) message.model = event.model;
			break;
		case 'progress':
			if (running && (running.phase === 'waiting' || running.phase === 'reading')) {
				// "processed" counts the cached tokens too; only the rest is read now.
				running.phase = 'reading';
				running.done = Math.max(0, event.processed - event.cache);
				running.total = Math.max(0, event.total - event.cache);
				running.prompt = event.total;
				running.progress = running.total > 0 ? Math.min(1, running.done / running.total) : 1;
			}
			break;
		case 'delta':
			if (message.first_token_ms === undefined && running && !running.resumed) message.first_token_ms = now - running.started;
			if (running && (event.content || event.reasoning)) running.tokens += 1;
			if (event.reasoning) {
				message.reasoning = (message.reasoning ?? '') + event.reasoning;
				if (running) {
					if (running.phase !== 'thinking') running.thinkingSince = now;
					running.phase = 'thinking';
					message.thinking_ms = now - (running.thinkingSince ?? now);
				}
			}
			if (event.content) {
				message.content += event.content;
				if (running) {
					if (running.phase === 'thinking' && running.thinkingSince !== undefined) message.thinking_ms = now - running.thinkingSince;
					running.phase = 'writing';
				}
			}
			if (event.toolCalls.length) message.tool_calls = mergeToolCalls(message.tool_calls ?? [], event.toolCalls);
			break;
		case 'done':
			if (event.timings) message.timings = event.timings;
			message.finish = event.finishReason === 'length' ? 'length' : event.finishReason === 'tool_calls' ? 'tool_calls' : 'stop';
			break;
		case 'error':
			return new ApiError(0, event.message, event.code);
	}
	return null;
}

export function driveBytes(live: LiveState, model: string): number | null {
	return live.metrics?.models[model]?.paging?.bytes_read ?? null;
}

// How much of the model the answer read from the drive, in the numbers of the message.
export function measureDrive(live: LiveState, message: ChatMessage, running: Running): void {
	const end = driveBytes(live, running.model);
	if (running.driveStart === null || end === null || end < running.driveStart) return;
	const hit = live.metrics?.models[running.model]?.paging?.cache_hit_rate;
	message.timings = { ...(message.timings ?? {}), drive_bytes: end - running.driveStart, ...(hit === undefined ? {} : { expert_hit_rate: hit }) };
}
