// The raw counters of the expert cache (developer level): the groups, the technical names and how each value is written.
import type { Locale, MessageKey, Params } from '$lib/i18n';
import { formatBytes, formatNumber } from '$lib/format';

type Translate = (key: MessageKey, params?: Params) => string;
type Kind = 'count' | 'bytes' | 'time' | 'rate';

interface Counter {
	label: MessageKey;
	// The name in the answer of the engine, also shown on the screen.
	name: string;
	kind: Kind;
	// A value that is worked out from others, or one with two parts.
	value?: (values: Counters) => number;
	second?: string;
}

export type Counters = Record<string, number>;

export interface CounterGroup {
	title: MessageKey;
	rows: Counter[];
}

const count = (label: MessageKey, name: string): Counter => ({ label, name, kind: 'count' });
const bytes = (label: MessageKey, name: string): Counter => ({ label, name, kind: 'bytes' });
const time = (label: MessageKey, name: string): Counter => ({ label, name, kind: 'time' });

export const counterGroups: readonly CounterGroup[] = [
	{
		title: 'counters.cache',
		rows: [
			count('counters.cacheHits', 'cache_hits'),
			count('counters.cacheMisses', 'cache_misses'),
			count('counters.evictions', 'evictions'),
			count('counters.resident', 'resident_experts'),
			count('counters.pinned', 'pinned_experts'),
			count('counters.waits', 'waits'),
			count('counters.duplicates', 'duplicate_requests'),
			{ label: 'counters.generation', name: 'tokens_predicted / tokens_predicted_seconds', kind: 'rate', value: (values) => ratio(values.tokens_predicted, values.tokens_predicted_seconds) }
		]
	},
	{
		title: 'counters.driveGroup',
		rows: [
			bytes('counters.logical', 'bytes_read'),
			bytes('counters.physical', 'physical_bytes'),
			bytes('counters.direct', 'direct_bytes'),
			count('counters.reads', 'read_count'),
			{ label: 'counters.averageRead', name: 'bytes_read / read_count', kind: 'bytes', value: (values) => ratio(values.bytes_read, values.read_count) },
			time('counters.averageTime', 'average_read_latency_us'),
			count('counters.fallback', 'fallback_reads'),
			time('counters.queue', 'io_queue_us'),
			time('counters.remap', 'remap_wait_us'),
			time('counters.computeWait', 'compute_wait_us'),
			count('counters.async', 'async_experts'),
			count('counters.overlap', 'compute_with_io_pending')
		]
	},
	{
		title: 'counters.prefetchGroup',
		rows: [
			count('counters.prefetchReads', 'prefetch_reads'),
			count('counters.prefetchHits', 'prefetch_hits'),
			count('counters.prefetchWasted', 'prefetch_wasted'),
			count('counters.prefetchPromoted', 'prefetch_promoted'),
			count('counters.prefetchSkipped', 'prefetch_skipped')
		]
	},
	{
		title: 'counters.pleGroup',
		rows: [
			bytes('counters.pleCache', 'ple_cache_bytes'),
			count('counters.pleHits', 'ple_cache_hits'),
			count('counters.plePages', 'ple_pages_read'),
			bytes('counters.pleRead', 'ple_bytes_read'),
			count('counters.pleEvictions', 'ple_evictions')
		]
	},
	{
		title: 'counters.memoryGroup',
		rows: [
			bytes('counters.rss', 'process_rss_bytes'),
			bytes('counters.peak', 'process_peak_rss_bytes'),
			bytes('counters.private', 'process_private_bytes'),
			{ ...bytes('counters.committed', 'cache_committed_bytes'), second: 'cache_limit_bytes' },
			bytes('counters.resizePending', 'resize_pending_bytes'),
			count('counters.resizeFailures', 'resize_failures')
		]
	},
	{
		title: 'counters.gpuGroup',
		rows: [bytes('counters.gpuCache', 'device_committed_bytes'), count('counters.gpuHits', 'device_cache_hits'), bytes('counters.gpuUpload', 'device_upload_bytes')]
	}
];

function ratio(part = 0, whole = 0): number {
	return whole > 0 ? part / whole : 0;
}

// Only the numbers of the answer, with the writing counters of the engine.
export function numbersOf(...sources: readonly (Record<string, unknown> | null)[]): Counters {
	const result: Counters = {};
	for (const source of sources) for (const [name, value] of Object.entries(source ?? {})) if (typeof value === 'number') result[name] = value;
	return result;
}

// The counters in the text of GET /metrics: "llamacpp:tokens_predicted_total 1234".
export function engineCounters(text: string): Counters {
	const result: Counters = {};
	for (const match of text.matchAll(/^llamacpp:(\w+?)(?:_total)?(?:\{[^}]*\})? ([\d.eE+-]+)\s*$/gm)) if (match[1]) result[match[1]] = Number(match[2]);
	return result;
}

export const technicalName = (counter: Counter): string => (counter.second ? `${counter.name} / ${counter.second}` : counter.name);

export function counterText(counter: Counter, values: Counters, locale: Locale, t: Translate): string {
	const value = counter.value ? counter.value(values) : (values[counter.name] ?? 0);
	if (counter.kind === 'bytes') return counter.second ? `${formatBytes(locale, value)} / ${formatBytes(locale, values[counter.second] ?? 0)}` : formatBytes(locale, value);
	if (counter.kind === 'time') return value >= 1_000_000 ? t('counters.seconds', { value: formatNumber(locale, value / 1_000_000) }) : t('counters.milliseconds', { value: formatNumber(locale, value / 1000, 2) });
	if (counter.kind === 'rate') return t('counters.rate', { value: formatNumber(locale, value) });
	return formatNumber(locale, value, 0);
}
