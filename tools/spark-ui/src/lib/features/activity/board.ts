// The numbers of the engine board, worked out from the live state. Plain functions, so the tests can check every case.
import type { ActivityLive, ActivitySeries, LiveMetrics, ModelMetrics, RequestRow } from '$lib/api/types';
import { inBackground } from './requests';

type Values = readonly (number | null)[];

const sumOf = (values: readonly (number | null | undefined)[]): number | null => {
	const known = values.filter((value): value is number => typeof value === 'number');
	return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
};

const KEYS = ['write', 'read', 'drive', 'hits', 'lookups', 'wait_ms', 'busy_ms'] as const;

// The last five minutes of some models together. Speeds add up, as the models work at the same time.
export function combined(activity: ActivityLive | null, ids: readonly string[]): ActivitySeries | null {
	if (!activity) return null;
	const rows = ids.flatMap((id) => activity.models[id] ?? []);
	if (rows.length === 0) return null;
	const result = {} as ActivitySeries;
	for (const key of KEYS) result[key] = Array.from({ length: activity.points }, (_, index) => sumOf(rows.map((row) => row[key][index])));
	return result;
}

export const lastKnown = (values: Values, count: number): number[] => values.filter((value): value is number => value !== null).slice(-count);

// The share of "part" in "whole" over the last points that have something in them, from 0 to 1. null: nothing was measured.
export function share(part: Values, whole: Values, points: number): number | null {
	let sum = 0;
	let total = 0;
	for (let index = whole.length - 1, used = 0; index >= 0 && used < points; index--) {
		const value = whole[index] ?? 0;
		if (value <= 0) continue;
		total += value;
		sum += Math.min(value, part[index] ?? 0);
		used++;
	}
	return total > 0 ? sum / total : null;
}

// The same share for each point, for the small line in the card.
export function shares(part: Values, whole: Values): (number | null)[] {
	return whole.map((value, index) => (value && value > 0 ? Math.min(1, (part[index] ?? 0) / value) : null));
}

// The model that the board is about when all of them are chosen: the one that works now, else the last one that worked.
export function focusOf(ids: readonly string[], metrics: LiveMetrics | null, activity: ActivityLive | null, lastLoaded?: string): string {
	const working = ids.find((id) => metrics?.models[id]?.writing) ?? ids.find((id) => metrics?.models[id]?.generating);
	if (working) return working;
	let best = '';
	let newest = -1;
	for (const id of ids) {
		const last = activity?.models[id]?.write.findLastIndex((value) => value !== null) ?? -1;
		if (last > newest) [best, newest] = [id, last];
	}
	if (best) return best;
	return ids.find((id) => id === lastLoaded) ?? ids[0] ?? '';
}

// The writing speed of the chosen models now. When none of them writes, it is the speed of the last answer.
export function writeSpeed(ids: readonly string[], metrics: LiveMetrics | null, focus: string): number | null {
	const rows = ids.map((id) => metrics?.models[id]).filter((row): row is ModelMetrics => Boolean(row?.writing && row.tokens_per_second > 0));
	const speed = rows.length > 0 ? rows.reduce((total, row) => total + row.tokens_per_second, 0) : (metrics?.models[focus]?.tokens_per_second ?? 0);
	return speed > 0 ? speed : null;
}

// How much of the message came from the cache, for the last messages of the chat and the agents. Oldest first.
export function cacheSavings(requests: readonly RequestRow[], ids: readonly string[] | null, count: number): number[] {
	return requests
		.filter((row) => !inBackground(row) && row.input_tokens > 0 && row.state !== 'queued' && row.state !== 'loading' && (!ids || ids.includes(row.model)))
		.slice(0, count)
		.map((row) => Math.min(1, row.cached_tokens / row.input_tokens))
		.reverse();
}

// The experts of the layer, for the hive and for the sentence next to it.
export function expertCounts(states: string): { memory: number; read: number; drive: number } {
	const counts = { memory: 0, read: 0, drive: 0 };
	for (const state of states) counts[state === '1' ? 'memory' : state === '2' ? 'read' : 'drive']++;
	return counts;
}

export type Limit = 'drive' | 'both' | 'compute' | 'none';

// What slows the model down: "wait" is the share of the time that goes to waiting for the drive.
export function limitOf(wait: number | null): Limit {
	if (wait === null) return 'none';
	return wait >= 0.4 ? 'drive' : wait >= 0.1 ? 'both' : 'compute';
}
