// The messages of a conversation as the reader sees them. An answer that used tools is several messages (the model asks for a
// tool, the results come back, the model goes on), and shows as one answer.
import type { Timings } from './stream';
import type { ChatMessage, FinishReason } from './types';

export interface AnswerPart {
	message: ChatMessage;
	// The results of the tools this message asked for.
	results: ChatMessage[];
}

export interface Answer {
	kind: 'answer';
	// The first message. Its versions are the versions of the whole answer.
	id: string;
	parts: AnswerPart[];
	// The last message: an answer that stopped goes on from here.
	last: ChatMessage;
}

export type Turn = { kind: 'user'; message: ChatMessage } | Answer;

export function turnsOf(path: readonly ChatMessage[]): Turn[] {
	const turns: Turn[] = [];
	let answer: Answer | null = null;
	let before: ChatMessage | undefined;
	for (const message of path) {
		if (message.role === 'user') {
			turns.push({ kind: 'user', message });
			answer = null;
		} else if (message.role === 'assistant') {
			if (answer && before?.role === 'tool') {
				answer.parts.push({ message, results: [] });
				answer.last = message;
			} else {
				answer = { kind: 'answer', id: message.id, parts: [{ message, results: [] }], last: message };
				turns.push(answer);
			}
		} else if (message.role === 'tool' && answer) {
			answer.parts.at(-1)?.results.push(message);
			answer.last = message;
		}
		before = message;
	}
	return turns;
}

// How the whole answer ended.
export function finishOf(answer: Answer): FinishReason | null | undefined {
	// Tools were asked for, and the window closed before they started.
	if (answer.last.role !== 'tool') return answer.last.finish === 'tool_calls' ? 'aborted' : answer.last.finish;
	return answer.last.tool?.state === 'custom' ? 'stop' : 'aborted';
}

export function textOf(answer: Answer): string {
	return answer.parts
		.map((part) => part.message.content.trim())
		.filter(Boolean)
		.join('\n\n');
}

// The numbers of all the messages of an answer together, for its engine card.
export function timingsOf(answer: Answer): Timings | undefined {
	const all = answer.parts.map((part) => part.message.timings).filter((item) => item !== undefined);
	if (all.length < 2) return all[0];
	const sum = (key: keyof Timings): number | undefined => {
		const values = all.map((item) => item[key]).filter((value) => value !== undefined);
		return values.length ? values.reduce((total, value) => total + value, 0) : undefined;
	};
	const predicted = sum('predicted_n');
	const ms = sum('predicted_ms');
	const result: Timings = { predicted_n: predicted, predicted_ms: ms, prompt_n: sum('prompt_n'), prompt_ms: sum('prompt_ms'), cache_n: sum('cache_n'), drive_bytes: sum('drive_bytes') };
	const measured = all.filter((item) => item.predicted_ms !== undefined && item.predicted_ms > 0 && item.predicted_n !== undefined);
	const generated = measured.reduce((total, item) => total + Math.max(0, item.predicted_n! - 1), 0);
	const generationMs = measured.reduce((total, item) => total + item.predicted_ms!, 0);
	result.predicted_per_second = generationMs > 0 ? generated * 1000 / generationMs : all.findLast((item) => item.predicted_per_second !== undefined)?.predicted_per_second;
	result.expert_hit_rate = all.findLast((item) => item.expert_hit_rate !== undefined)?.expert_hit_rate;
	return Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)) as Timings;
}

export interface Round {
	number: number;
	// Reading and writing of the model.
	writeMs: number;
	tokens: number;
	toolMs: number;
}

export function roundsOf(answer: Answer): Round[] {
	return answer.parts.map(({ message, results }, index) => ({
		number: index + 1,
		writeMs: (message.timings?.prompt_ms ?? 0) + (message.timings?.predicted_ms ?? 0),
		tokens: message.timings?.predicted_n ?? 0,
		toolMs: results.reduce((total, result) => total + (result.tool?.milliseconds ?? 0), 0)
	}));
}
