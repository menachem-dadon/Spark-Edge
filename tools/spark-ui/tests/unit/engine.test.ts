import { describe, expect, it } from 'vitest';
import type { LibraryModel, LiveMetrics, LoadProgress, ManagerStatus, RuntimeModel } from '$lib/api/types';
import { failureMessage } from '$lib/features/models/model-info';
import { engineView, loadFraction } from '$lib/state/engine';

const GB = 1024 ** 3;
const ready = { phase: 'ready', server_ready: true, running: true } as ManagerStatus;

function runtime(id: string, value: RuntimeModel['status']['value'], extra: Partial<RuntimeModel> = {}): RuntimeModel {
	return { id, status: { value }, ...extra };
}

function library(id: string, size = 20 * GB, meta: LibraryModel['metadata'] = {}): LibraryModel {
	return { id, display_name: id.toUpperCase(), path: `C:/m/${id}.gguf`, size_bytes: size, favorite: false, available: true, missing: false, draft_only: false, metadata: meta };
}

function metrics(models: LiveMetrics['models'] = {}): LiveMetrics {
	return { models, memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB } };
}

const idle = { generating: false, tokens_per_second: 0, prompt_tokens_per_second: 0, drive_bytes_per_second: 0, engine: true, paging: null };

describe('engine strip', () => {
	it('says when the manager or the model server is not there', () => {
		expect(engineView({ online: false, status: ready, models: [], library: [], metrics: null }).state).toBe('offline');
		expect(engineView({ online: true, status: null, models: [], library: [], metrics: null }).state).toBe('offline');
		expect(engineView({ online: true, status: { ...ready, phase: 'starting' }, models: [], library: [], metrics: null }).state).toBe('starting');
		expect(engineView({ online: true, status: { ...ready, phase: 'exited' }, models: [], library: [], metrics: null }).state).toBe('stopped');
	});

	it('tells a crash from a stop, and a stop that waits', () => {
		const state = (extra: Partial<ManagerStatus>) => engineView({ online: true, status: { ...ready, ...extra }, models: [], library: [], metrics: null });
		expect(state({ phase: 'backoff', crash_count: 1 }).state).toBe('recovering');
		expect(state({ phase: 'starting', crash_count: 2 }).state).toBe('recovering');
		expect(state({ phase: 'starting', crash_count: 0 }).state).toBe('starting');
		expect(state({ phase: 'safe_mode', crash_count: 3 }).state).toBe('safe');
		expect(state({ phase: 'draining', active_requests: 2 })).toMatchObject({ state: 'draining', waiting: 2 });
	});

	it('says that a model crashed, and when it does not come back by itself', () => {
		const failure = { code: 'memory' as const, text: 'out of memory', lines: [], crashed: true };
		const crashes = { count: 3, safe_mode: true, at_ms: 1, exit_code: 5, known_good: false };
		expect(failureMessage(failure).key).toBe('failure.crashedMemory');
		expect(failureMessage({ ...failure, code: 'other' }).key).toBe('failure.crashed');
		expect(failureMessage(failure, { ...crashes, safe_mode: false }).key).toBe('failure.crashedMemory');
		expect(failureMessage(undefined, crashes).key).toBe('failure.crashedSafe');
	});

	it('shows the memory of the computer when no model is loaded', () => {
		const view = engineView({ online: true, status: ready, models: [runtime('a', 'unloaded')], library: [library('a')], metrics: metrics() });
		expect(view.state).toBe('idle');
		expect(view.modelId).toBeUndefined();
		expect(view.memoryTotalBytes).toBe(16 * GB);
		expect(view.memoryUsedBytes).toBeCloseTo(11.2 * GB);
	});

	it('prefers the model that writes, then the one that loads, then the last loaded', () => {
		const models = [runtime('a', 'loaded'), runtime('b', 'loaded', { sparkmoe: { favorite: false, is_default: false, last_loaded: true } }), runtime('c', 'loading')];
		const lib = [library('a'), library('b'), library('c')];
		expect(engineView({ online: true, status: ready, models, library: lib, metrics: metrics({ a: { ...idle, generating: true, tokens_per_second: 3.1 } }) })).toMatchObject({ state: 'generating', modelId: 'a', tokensPerSecond: 3.1, otherLoaded: 1 });
		expect(engineView({ online: true, status: ready, models, library: lib, metrics: metrics() })).toMatchObject({ state: 'loading', modelId: 'c', modelName: 'C' });
		const settled = models.slice(0, 2);
		expect(engineView({ online: true, status: ready, models: settled, library: lib, metrics: metrics() })).toMatchObject({ state: 'loaded', modelId: 'b', otherLoaded: 1 });
	});

	it('reports the failed load that the user asked for, with its reason', () => {
		const failure = { code: 'architecture' as const, detail: 'sensenova_loop', text: 'unknown model architecture', lines: ['E llama_model_load: error'] };
		const failed = runtime('a', 'unloaded', { sparkmoe: { favorite: false, is_default: false, last_loaded: false, failure } });
		failed.status.failed = true;
		const asked = { ...ready, last_failure: 'a' };
		expect(engineView({ online: true, status: asked, models: [failed], library: [library('a')], metrics: metrics() })).toMatchObject({ state: 'failed', modelId: 'a', tier: undefined, failure });
		// A failure that no action of the user asked for now does not take the strip, and a loaded model still shows.
		expect(engineView({ online: true, status: ready, models: [failed], library: [library('a')], metrics: metrics() }).state).toBe('idle');
		expect(engineView({ online: true, status: ready, models: [failed, runtime('b', 'loaded')], library: [library('a'), library('b')], metrics: metrics() })).toMatchObject({ state: 'loaded', modelId: 'b' });
	});

	it('says which model loads again after a restart, also before its load begins', () => {
		const status = { ...ready, reloading: 'b' };
		const lib = [library('a'), library('b')];
		expect(engineView({ online: true, status, models: [runtime('a', 'unloaded'), runtime('b', 'unloaded')], library: lib, metrics: metrics() })).toMatchObject({ state: 'reloading', modelId: 'b', progress: 0 });
		const loading = runtime('b', 'loading');
		loading.status.progress = { current: 'text_model', value: 0.5 };
		expect(engineView({ online: true, status, models: [runtime('a', 'unloaded'), loading], library: lib, metrics: metrics() })).toMatchObject({ state: 'reloading', progress: 0.5 });
		expect(engineView({ online: true, status, models: [runtime('a', 'unloaded'), runtime('b', 'loaded')], library: lib, metrics: metrics() })).toMatchObject({ state: 'loaded', modelId: 'b' });
	});

	it('splits a paging model between memory and the drive', () => {
		const lib = [library('moe', 20 * GB, { resident_bytes: 2 * GB, expert_bytes: 18 * GB })];
		const paging = { enabled: true, process_rss_bytes: 6 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 10, bytes_read: 1 };
		const view = engineView({ online: true, status: ready, models: [runtime('moe', 'loaded')], library: lib, metrics: metrics({ moe: { ...idle, paging, drive_bytes_per_second: 182 * 1024 * 1024 } }) });
		expect(view.tier).toEqual({ ramBytes: 8 * GB, driveBytes: 12 * GB, throughDrive: true });
		expect(view.driveBytesPerSecond).toBe(182 * 1024 * 1024);
		// No speed is shown before the model wrote anything.
		expect(view.tokensPerSecond).toBeUndefined();
		// Before the engine tells it, a model with experts is not called whole in memory. Without paging it is.
		const tier = (state: 'loading' | 'loaded', live: Parameters<typeof metrics>[0]) => engineView({ online: true, status: ready, models: [runtime('moe', state)], library: lib, metrics: metrics(live) }).tier;
		expect(tier('loading', {})).toBeUndefined();
		expect(tier('loaded', { moe: { ...idle, engine: false, paging: null } })).toBeUndefined();
		expect(tier('loaded', { moe: { ...idle, engine: true, paging: null } })).toEqual({ ramBytes: 20 * GB, driveBytes: 0, throughDrive: false });
	});

	it('keeps a model without paging in memory', () => {
		const view = engineView({ online: true, status: ready, models: [runtime('a', 'loaded')], library: [library('a', 8 * GB)], metrics: metrics({ a: idle }) });
		expect(view.tier).toEqual({ ramBytes: 8 * GB, driveBytes: 0, throughDrive: false });
		expect(view.driveBytesPerSecond).toBeUndefined();
	});

	it('turns the load stages into one fraction', () => {
		expect(loadFraction(undefined)).toBe(0);
		const of = (progress: LoadProgress) => loadFraction({ value: 'loading', progress });
		expect(of({ current: 'text_model', value: 0.5 })).toBe(0.5);
		expect(of({ stages: ['text_model', 'mmproj_model'], current: 'text_model', value: 1 })).toBeCloseTo(0.9);
		expect(of({ stages: ['text_model', 'mmproj_model'], current: 'mmproj_model', value: 0.5 })).toBeCloseTo(0.95);
		expect(of({ stages: ['text_model'], current: 'text_model', value: 7 })).toBe(1);
	});

	it('follows the whole load that the manager measures, not only the weights', () => {
		const weights: LoadProgress = { stages: ['text_model'], current: 'text_model', value: 1 };
		expect(loadFraction({ value: 'loading', progress: weights, load: 0.6 })).toBe(0.6);
		expect(loadFraction({ value: 'loading', load: 0 })).toBe(0);
		expect(loadFraction({ value: 'loading', progress: weights, load: 3 })).toBe(1);
	});
});
