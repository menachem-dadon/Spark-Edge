// Wave UI-6, the Activity screen: the numbers of the board, the chart, the list of requests, the counters and the log reader.
import { describe, expect, it } from 'vitest';
import type { ActivityLive, ActivitySeries, LiveMetrics, ModelMetrics, RequestRow } from '$lib/api/types';
import { expertCells, hiveLayout } from '$lib/design-system/hive';
import { cacheSavings, combined, expertCounts, focusOf, lastKnown, limitOf, share, shares, writeSpeed } from '$lib/features/activity/board';
import { frameOf, nearest, niceMax, paths, scaleOf, sparkPoints } from '$lib/features/activity/chart';
import { counterGroups, counterText, engineCounters, numbersOf } from '$lib/features/activity/counters';
import { componentKey, components, detailsOf, eventKey } from '$lib/features/activity/log-events';
import { filterLog, LogReader, sessionTime } from '$lib/features/activity/logs';
import { filterRequests, headline, isPreparation, merged, phasesOf, pillOf, protocolName, underAnswers, type RequestFilter } from '$lib/features/activity/requests';
import { translate, type MessageKey, type Params } from '$lib/i18n';

const t = (key: MessageKey, params?: Params) => translate('en', key, params);
const GB = 1024 ** 3;

const empty: ActivitySeries = { write: [null, null, null], read: [null, null, null], drive: [null, null, null], hits: [0, 0, 0], lookups: [0, 0, 0], wait_ms: [0, 0, 0], busy_ms: [0, 0, 0] };
const activity = (models: Record<string, Partial<ActivitySeries>>): ActivityLive => ({ step_ms: 5000, points: 3, end_ms: 0, models: Object.fromEntries(Object.entries(models).map(([id, row]) => [id, { ...empty, ...row }])) });
const metrics = (models: Record<string, Partial<ModelMetrics>>) => ({ models, memory: { total_bytes: 0, available_bytes: 0 } }) as unknown as LiveMetrics;

describe('the engine board', () => {
	it('adds up models that work together and keeps the gaps', () => {
		const both = combined(activity({ a: { write: [1, null, 3], drive: [10, null, 0] }, b: { write: [2, null, null] } }), ['a', 'b']);
		expect(both?.write).toEqual([3, null, 3]);
		expect(both?.drive).toEqual([10, null, 0]);
		expect(combined(activity({ a: {} }), ['other'])).toBeNull();
		expect(combined(null, ['a'])).toBeNull();
	});

	it('counts a share only over moments with something in them', () => {
		expect(share([5, 0, 1], [10, 0, 10], 12)).toBe(0.3);
		expect(share([5, 0, 1], [10, 0, 10], 1)).toBe(0.1);
		expect(share([0, 0], [0, 0], 12)).toBeNull();
		expect(shares([5, 0], [10, 0])).toEqual([0.5, null]);
		expect(lastKnown([1, null, 2, 3], 2)).toEqual([2, 3]);
	});

	it('is about the model that works, else the last one that worked', () => {
		const live = activity({ a: { write: [1, null, null] }, b: { write: [null, 2, null] } });
		expect(focusOf(['a', 'b'], metrics({ a: { writing: true } }), live)).toBe('a');
		expect(focusOf(['a', 'b'], metrics({ a: { generating: true } }), live)).toBe('a');
		expect(focusOf(['a', 'b'], metrics({}), live)).toBe('b');
		expect(focusOf(['a', 'b'], metrics({}), activity({}), 'b')).toBe('b');
		expect(focusOf([], null, null)).toBe('');
	});

	it('shows the speed of the models that write, else of the last answer', () => {
		const live = metrics({ a: { writing: true, tokens_per_second: 3 }, b: { writing: true, tokens_per_second: 20 }, c: { tokens_per_second: 7 } });
		expect(writeSpeed(['a', 'b', 'c'], live, 'a')).toBe(23);
		expect(writeSpeed(['c'], live, 'c')).toBe(7);
		expect(writeSpeed(['d'], live, 'd')).toBeNull();
	});

	it('takes the cache savings from real messages, not from background work', () => {
		const row = (kind: string, input: number, cached: number) => ({ model: 'a', state: 'done', source: { kind }, input_tokens: input, cached_tokens: cached }) as RequestRow;
		expect(cacheSavings([row('agent', 100, 92), row('helper', 10, 0), row('chat', 0, 0), row('chat', 10, 5)], null, 12)).toEqual([0.5, 0.92]);
		expect(cacheSavings([row('agent', 100, 92)], ['b'], 12)).toEqual([]);
	});

	it('says what limits the speed', () => {
		expect([limitOf(null), limitOf(0.54), limitOf(0.2), limitOf(0.02)]).toEqual(['none', 'drive', 'both', 'compute']);
		expect(expertCounts('0112')).toEqual({ memory: 2, read: 1, drive: 1 });
	});
});

describe('the expert hive', () => {
	it('has one cell for each expert', () => {
		for (const count of [2, 8, 60, 64, 127, 128, 160, 256, 384]) {
			const { cells } = expertCells(count);
			expect(cells).toHaveLength(count);
			expect(new Set(cells.map((cell) => cell.points)).size).toBe(count);
		}
		// 127 experts are the full hive of the approved design.
		expect(expertCells(127)).toEqual(hiveLayout(6, 11, 2));
	});
});

describe('the chart', () => {
	it('picks round numbers for the axis', () => {
		expect([0, 3.4, 23, 49, 51, 182].map(niceMax)).toEqual([1, 5, 25, 50, 100, 200]);
	});

	it('breaks the line where nothing was measured', () => {
		const values = [1, 2, null, 3];
		const scale = scaleOf(values, frameOf(600), false);
		const { line, area, alone } = paths(values, scale);
		expect(line.match(/M/g)).toHaveLength(2);
		expect(area.match(/Z/g)).toHaveLength(2);
		expect(alone).toEqual([3]);
		expect(paths([null, null], scale).line).toBe('');
	});

	it('runs from right to left in Hebrew', () => {
		const frame = frameOf(600);
		const values = [1, 2, 3];
		const [ltr, rtl] = [scaleOf(values, frame, false), scaleOf(values, frame, true)];
		expect(ltr.x(0)).toBeLessThan(ltr.x(2));
		expect(rtl.x(0)).toBeGreaterThan(rtl.x(2));
		const [first, last] = sparkPoints([1, 2], 100, 28, true);
		expect(first?.x).toBeGreaterThan(last?.x ?? 100);
	});

	it('finds the point under the pointer', () => {
		const frame = frameOf(600);
		const scale = scaleOf(Array<number>(60).fill(1), frame, false);
		expect(nearest(0, frame, 60)).toBe(0);
		expect(nearest(600, frame, 60)).toBe(59);
		expect(nearest(scale.along(20), frame, 60)).toBe(20);
	});
});

describe('the list of requests', () => {
	const source = (kind: RequestRow['source']['kind'], name = '') => ({ kind, id: name, name, network: false });
	const row = (id: number, extra: Partial<RequestRow> = {}): RequestRow =>
		({ id, started_ms: id * 1000, state: 'done', source: source('chat'), model: 'm', queue_ms: 0, load_ms: 0, prompt_ms: 0, generation_ms: 0, duration_ms: 0, error: '', ...extra }) as RequestRow;

	it('has each request once, with its newest state first', () => {
		const list = merged([row(2), row(1, { state: 'writing' })], [row(1, { state: 'reading' }), row(3, { state: 'queued' })]);
		expect(list.map((item) => [item.id, item.state])).toEqual([[3, 'queued'], [2, 'done'], [1, 'reading']]);
	});

	it('filters by who asked, by errors and by text', () => {
		const rows = [row(1), row(2, { source: source('prepare') }), row(3, { source: source('agent', 'Codex'), state: 'error' }), row(4, { source: source('api', 'curl') })];
		const ids = (filter: RequestFilter, query = '') => filterRequests(rows, filter, query, (item) => [item.source.name, item.model]).map((item) => item.id);
		expect(ids('all')).toEqual([1, 2, 3, 4]);
		expect(ids('chats')).toEqual([1, 2]);
		expect(ids('agents')).toEqual([3, 4]);
		expect(ids('errors')).toEqual([3]);
		expect(ids('all', ' CODEX ')).toEqual([3]);
	});

	it('puts the preparation of the cache under the answer before it', () => {
		const answer = row(1, { started_ms: 1000, duration_ms: 5000, conversation: 'a', model: 'big' });
		const ahead = row(2, { started_ms: 6100, source: source('prepare'), conversation: 'a', model: 'big', output_tokens: 1 });
		const title = row(3, { started_ms: 6200, source: source('helper'), conversation: 'a', model: 'small', output_tokens: 9 });
		const split = underAnswers([title, ahead, answer]);
		expect(split.rows.map((item) => item.id)).toEqual([3, 1]);
		expect(split.prepared.get(1)?.id).toBe(2);
		// The answer of another conversation, of another model, or of long ago is not its answer.
		for (const other of [{ conversation: 'b' }, { model: 'small' }, { duration_ms: 1, started_ms: -60_000 }]) expect(underAnswers([ahead, { ...answer, ...other }]).rows).toHaveLength(2);
	});

	it('knows the preparation in the rows of older versions', () => {
		const old = (extra: Partial<RequestRow>) => isPreparation(row(1, { source: source('helper'), conversation: '', output_tokens: 1, ...extra }));
		expect([old({}), old({ output_tokens: 9 }), old({ conversation: 'a' }), old({ source: source('chat') }), old({ state: 'error' })]).toEqual([true, false, false, false, false]);
	});

	it('lets the current part of a running request grow', () => {
		const running = row(1, { state: 'writing', started_ms: 0, queue_ms: 100, prompt_ms: 6000, generation_ms: 1000 });
		expect(phasesOf(running, 10_000)).toEqual({ queue: 100, load: 0, read: 6000, write: 3900, total: 10_000 });
		expect(phasesOf(row(1, { state: 'loading', started_ms: 0, queue_ms: 100 }), 5000).load).toBe(4900);
		expect(phasesOf(row(1, { state: 'error', duration_ms: 500 }), 99_000).total).toBe(500);
	});

	it('speaks about the request that writes, before background work', () => {
		const helper = row(1, { state: 'writing', source: source('helper') });
		expect(headline([helper, row(2, { state: 'queued' }), row(3, { state: 'reading' })])?.id).toBe(3);
		expect(headline([helper])?.id).toBe(1);
		expect(headline([])).toBeUndefined();
		expect(pillOf('stopped').tone).toBe('pill-warn');
		expect([protocolName('messages'), protocolName('new')]).toEqual(['Anthropic Messages', 'new']);
	});
});

describe('the raw counters', () => {
	it('are written with their units', () => {
		const engine = engineCounters('# HELP x\nllamacpp:tokens_predicted_total 310\nllamacpp:tokens_predicted_seconds_total 100\n');
		const values = numbersOf({ cache_hits: 412906, bytes_read: 61.4 * GB, io_queue_us: 212_600_000, average_read_latency_us: 1840, cache_committed_bytes: 2 * GB, cache_limit_bytes: 3 * GB, enabled: true, read_count: 100 }, engine);
		const rows = counterGroups.flatMap((group) => group.rows);
		const text = (name: string) => {
			const found = rows.find((row) => row.name === name);
			return found ? counterText(found, values, 'en', t) : undefined;
		};
		expect(text('cache_hits')).toBe('412,906');
		expect(text('bytes_read')).toBe('61.4GB');
		expect(text('io_queue_us')).toBe(t('counters.seconds', { value: '212.6' }));
		expect(text('average_read_latency_us')).toBe(t('counters.milliseconds', { value: '1.84' }));
		expect(text('cache_committed_bytes')).toBe('2GB / 3GB');
		expect(text('tokens_predicted / tokens_predicted_seconds')).toBe(t('counters.rate', { value: '3.1' }));
		expect(text('prefetch_reads')).toBe('0');
		expect(new Set(rows.map((row) => row.name)).size).toBe(rows.length);
	});
});

describe('the log', () => {
	it('gives every line a time and a severity', () => {
		const lines = new LogReader().read(
			[
				'[2026-12-14 21:45:34] Spark Edge: Notification area icon ready',
				'0.00.005.213 I srv  init: ready',
				'0.02.100.860 W srv  setup: careful',
				'  more of the same',
				'[2026-12-14 21:46:00] Spark Edge: The engine could not start',
				'[55123] 0.00.001.000 E load: broken',
				'[55123] 0.10.001.000 I load: next',
				''
			].join('\n')
		);
		expect(lines.map((line) => [line.time, line.level, line.text])).toEqual([
			['21:45:34', 'INFO', 'Notification area icon ready'],
			['21:45:34', 'INFO', 'srv  init: ready'],
			['21:45:36', 'WARN', 'srv  setup: careful'],
			['21:45:36', 'WARN', '  more of the same'],
			['21:46:00', 'ERROR', 'The engine could not start'],
			// Another process has a clock of its own.
			['21:46:00', 'ERROR', '[55123] load: broken'],
			['21:46:10', 'INFO', '[55123] load: next']
		]);
	});

	it('waits for the end of a line', () => {
		const reader = new LogReader();
		expect(reader.read('[2026-12-14 21:45:34] Spark Ed')).toEqual([]);
		expect(reader.read('ge: Hello\r\n').map((line) => line.text)).toEqual(['Hello']);
	});

	it('has no time before the first known one, or the time of the session', () => {
		expect(new LogReader().read('0.00.005.213 I hello\n')[0]?.time).toBe('');
		expect(new LogReader(sessionTime('session-20261214-214534.log')).read('0.00.005.213 I hello\n')[0]?.time).toBe('21:45:34');
		expect(sessionTime('other.log')).toBe(0);
	});

	it('filters by severity and by text', () => {
		const lines = new LogReader().read('0.00.001.000 I one\n0.00.001.000 W two\n0.00.001.000 E three\n');
		expect(filterLog(lines, 'warn', '').map((line) => line.text)).toEqual(['two', 'three']);
		expect(filterLog(lines, 'err', '').map((line) => line.text)).toEqual(['three']);
		expect(filterLog(lines, 'all', 'ONE')).toHaveLength(1);
	});
});

describe('the events of the log', () => {
	it('have words of their own, and an unknown one shows what the log says', () => {
		for (const name of components) expect(t(componentKey(name)!)).toBeTruthy();
		expect(componentKey('later')).toBeNull();
		expect(t(eventKey('engine.crashed')!)).toBe('The model server crashed');
		expect(eventKey('message')).toBeNull();
	});

	it('list only the fields that have no place of their own', () => {
		const event = { ts: '2026-12-25T10:00:00.000Z', lvl: 'info' as const, cmp: 'settings', evt: 'settings.changed', msg: 'x', rid: 'req_1', model: 'a', settings: ['log_level'], status: 0, error: '' };
		expect(detailsOf(event)).toEqual(['settings: ["log_level"]', 'status: 0']);
	});
});
