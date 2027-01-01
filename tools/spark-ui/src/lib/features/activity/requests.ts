// The list of requests: the filter, the timeline and the small texts of a row. Plain functions, so the tests can check every case.
import type { RequestRow, RequestState } from '$lib/api/types';
import type { MessageKey } from '$lib/i18n';

export type RequestFilter = 'all' | 'chats' | 'agents' | 'errors';

// The list as the user left it: what is searched, the filter, and the request that is open.
export interface RequestsLook {
	query: string;
	filter: RequestFilter;
	open: number | null;
}

export const isRunning = (state: RequestState): boolean => state === 'queued' || state === 'loading' || state === 'reading' || state === 'writing';

// The app asked for it by itself, and no answer waits for it.
export const inBackground = (row: RequestRow): boolean => row.source.kind === 'helper' || row.source.kind === 'prepare';

// The model of a chat read its own answer ahead, for the next message. Older versions wrote it down as background work of no
// conversation with one word at the most.
export const isPreparation = (row: RequestRow): boolean => row.source.kind === 'prepare' || (row.source.kind === 'helper' && !row.conversation && row.output_tokens <= 1 && row.state !== 'error');

// It starts right after the answer.
const PREPARED_WITHIN_MS = 15_000;

// The preparation belongs to the answer before it, so it stands in the details of that request and not in a row of its own. Only one
// whose answer is not in the list any more keeps its row. The rows come and go out with the newest first.
export function underAnswers(rows: readonly RequestRow[]): { rows: RequestRow[]; prepared: Map<number, RequestRow> } {
	const prepared = new Map<number, RequestRow>();
	const left = rows.filter((row, index) => {
		if (!isPreparation(row)) return true;
		const answer = rows.slice(index + 1).find((other) => other.source.kind === 'chat' && other.model === row.model && (!row.conversation || other.conversation === row.conversation));
		if (!answer || prepared.has(answer.id) || row.started_ms - answer.started_ms - answer.duration_ms > PREPARED_WITHIN_MS) return true;
		prepared.set(answer.id, row);
		return false;
	});
	return { rows: left, prepared };
}

// The saved list with the running requests of the live channel, the newest first.
export function merged(saved: readonly RequestRow[], active: readonly RequestRow[]): RequestRow[] {
	const live = new Map(active.map((row) => [row.id, row]));
	const rows = saved.map((row) => {
		const current = live.get(row.id);
		live.delete(row.id);
		return current ?? row;
	});
	return [...live.values(), ...rows].sort((a, b) => b.started_ms - a.started_ms || b.id - a.id);
}

export function filterRequests(rows: readonly RequestRow[], filter: RequestFilter, query: string, names: (row: RequestRow) => readonly string[]): RequestRow[] {
	const text = query.trim().toLocaleLowerCase();
	return rows.filter((row) => {
		if (filter === 'chats' && row.source.kind !== 'chat' && !inBackground(row)) return false;
		// Any other program counts as an agent here: the list has no other kind of visitor.
		if (filter === 'agents' && row.source.kind !== 'agent' && row.source.kind !== 'api') return false;
		if (filter === 'errors' && row.state !== 'error') return false;
		return !text || names(row).some((name) => name.toLocaleLowerCase().includes(text));
	});
}

export interface Phases {
	queue: number;
	load: number;
	read: number;
	write: number;
	total: number;
}

// How long each part took, in milliseconds. In a running request the current part grows until "now".
export function phasesOf(row: RequestRow, now: number): Phases {
	const phases = { queue: row.queue_ms, load: row.load_ms, read: row.prompt_ms, write: row.generation_ms };
	const known = phases.queue + phases.load + phases.read + phases.write;
	if (isRunning(row.state)) {
		const rest = Math.max(0, now - row.started_ms - known);
		const part = { queued: 'queue', loading: 'load', reading: 'read', writing: 'write' } as const;
		phases[part[row.state as keyof typeof part]] += rest;
		return { ...phases, total: known + rest };
	}
	return { ...phases, total: Math.max(known, row.duration_ms) };
}

const pills: Record<RequestState, { tone: string; key: MessageKey }> = {
	queued: { tone: 'pill-info', key: 'requests.shortQueued' },
	loading: { tone: 'pill-info', key: 'requests.shortLoading' },
	reading: { tone: 'pill-info', key: 'requests.shortReading' },
	writing: { tone: 'pill-info', key: 'requests.shortWriting' },
	done: { tone: 'pill-live', key: 'requests.done' },
	stopped: { tone: 'pill-warn', key: 'requests.stopped' },
	error: { tone: 'pill-miss', key: 'requests.error' }
};

export const pillOf = (state: RequestState) => pills[state];

const nowKeys: Partial<Record<RequestState, MessageKey>> = { queued: 'requests.nowQueued', loading: 'requests.nowLoading', reading: 'requests.nowReading', writing: 'requests.nowWriting' };

export const nowKey = (state: RequestState): MessageKey => nowKeys[state] ?? 'requests.nowQueued';

const protocols: Record<string, string> = { chat: 'OpenAI Chat', responses: 'OpenAI Responses', messages: 'Anthropic Messages', completions: 'OpenAI Completions' };

export const protocolName = (protocol: string): string => protocols[protocol] ?? protocol;

// The request that the line at the top of the screen speaks about: one that writes, before one that waits.
export function headline(active: readonly RequestRow[]): RequestRow | undefined {
	const order: RequestState[] = ['writing', 'reading', 'loading', 'queued'];
	return [...active].sort((a, b) => Number(inBackground(a)) - Number(inBackground(b)) || order.indexOf(a.state) - order.indexOf(b.state))[0];
}
