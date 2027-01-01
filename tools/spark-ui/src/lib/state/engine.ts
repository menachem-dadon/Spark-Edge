// What the engine strip shows, worked out from the live state. Plain functions, so the tests can check every case.
import type { MessageKey, Params } from '$lib/i18n';
import type { LibraryModel, LiveMetrics, LoadFailure, LoadProgress, ManagerStatus, ModelCrashes, ModelMetrics, RuntimeModel } from '$lib/api/types';

export type EngineState = 'offline' | 'starting' | 'recovering' | 'draining' | 'safe' | 'stopped' | 'idle' | 'loading' | 'reloading' | 'loaded' | 'generating' | 'failed';

export interface EngineView {
	state: EngineState;
	// The model the strip is about, when there is one.
	modelId?: string;
	modelName?: string;
	// Load progress from 0 to 1, while a model loads.
	progress?: number;
	// Seconds since the load began, and seconds that are left when earlier loads of this model were measured.
	elapsed?: number;
	left?: number;
	// The speed of the answer that is written now, else of the last one since the model loaded.
	tokensPerSecond?: number;
	// The average of the earlier answers of this model, also from before it loaded.
	usualTokensPerSecond?: number;
	// It writes words now: it is past reading the message.
	writing?: boolean;
	driveBytesPerSecond?: number;
	// Memory of the whole computer.
	memoryUsedBytes?: number;
	memoryTotalBytes?: number;
	// How the model is split between memory and the drive.
	tier?: { ramBytes: number; driveBytes: number; throughDrive: boolean };
	// More models are loaded than the one shown.
	otherLoaded: number;
	// Why the load failed, for the "failed" state.
	failure?: LoadFailure;
	crashes?: ModelCrashes;
	// Requests that a stop waits for, for the "draining" state.
	waiting?: number;
}

// The share of the load that the stages after the main model take, each (the same split as the chat UI).
const TAIL_SHARE = 0.1;

// How much of a load is done, 0 to 1. The manager measures the whole load; the stages alone cover only the weights.
export function loadFraction(status: RuntimeModel['status'] | undefined): number {
	if (status?.load !== undefined) return Math.min(1, Math.max(0, status.load));
	const progress = status?.progress;
	if (!progress) return 0;
	const stages = progress.stages ?? [];
	const value = Math.min(1, Math.max(0, progress.value));
	const tail = Math.max(stages.length - 1, 0);
	const ceiling = 1 - tail * TAIL_SHARE;
	const index = stages.indexOf(progress.current);
	if (index <= 0) return value * ceiling;
	return ceiling + (index - 1 + value) * TAIL_SHARE;
}

// The time of a load in words: "about 20 seconds left" when it is known from earlier loads, else how long it takes so far.
export function loadTime(times: { elapsed?: number; left?: number }, t: (key: MessageKey, params?: Params) => string): string {
	const words = (seconds: number) => (seconds >= 90 ? t('downloads.minutes', { count: Math.round(seconds / 60) }) : t('downloads.seconds', { count: seconds }));
	if (times.left !== undefined) return times.left > 0 ? t('load.left', { time: words(Math.ceil(times.left / 5) * 5) }) : t('load.leftSoon');
	return times.elapsed ? t('load.elapsed', { time: words(times.elapsed) }) : '';
}

// How a loaded model is split between memory and the drive.
export function tierOf(library: LibraryModel | undefined, metrics: ModelMetrics | undefined): EngineView['tier'] {
	if (!library) return undefined;
	const meta = library.metadata ?? {};
	const size = library.size_bytes || 0;
	const paging = metrics?.paging;
	// Until the engine reports, nobody knows if a model with experts reads them from the drive.
	if (!paging && !metrics?.engine && (meta.expert_bytes ?? 0) > 0) return undefined;
	if (!paging?.enabled) return { ramBytes: size, driveBytes: 0, throughDrive: false };
	// With expert paging, the always-needed weights and the expert cache are in memory, the other experts are read from the drive.
	const resident = meta.resident_bytes ?? Math.max(0, size - (meta.expert_bytes ?? 0));
	const ram = Math.min(size, resident + paging.cache_committed_bytes);
	return { ramBytes: ram, driveBytes: Math.max(0, size - ram), throughDrive: size - ram > 0 };
}

export function engineView(input: {
	online: boolean;
	status: ManagerStatus | null;
	models: readonly RuntimeModel[];
	library: readonly LibraryModel[];
	metrics: LiveMetrics | null;
}): EngineView {
	const { status, models, metrics } = input;
	if (!input.online || !status) return { state: 'offline', otherLoaded: 0 };
	if (status.phase === 'draining') return { state: 'draining', waiting: status.active_requests, otherLoaded: 0 };
	if (status.phase === 'backoff' || (status.phase === 'starting' && (status.crash_count ?? 0) > 0)) return { state: 'recovering', otherLoaded: 0 };
	if (status.phase === 'starting') return { state: 'starting', otherLoaded: 0 };
	if (status.phase === 'safe_mode') return { state: 'safe', otherLoaded: 0 };
	if (status.phase !== 'ready') return { state: 'stopped', otherLoaded: 0 };
	const memory = metrics?.memory;
	const base = memory && memory.total_bytes > 0 ? { memoryUsedBytes: memory.total_bytes - memory.available_bytes, memoryTotalBytes: memory.total_bytes } : {};
	const running = models.filter((model) => ['loaded', 'loading', 'sleeping'].includes(model.status.value));
	const generating = running.find((model) => metrics?.models[model.id]?.generating);
	// A model that loads again after a restart comes first, also before its load begins.
	const reloading = status.reloading ? models.find((model) => model.id === status.reloading && model.status.value !== 'loaded' && model.status.value !== 'sleeping') : undefined;
	const loading = reloading ?? running.find((model) => model.status.value === 'loading');
	const loaded = running.filter((model) => model.status.value === 'loaded' || model.status.value === 'sleeping');
	// Only the load that the user asked for last shows its failure, until the next action on models.
	const failed = status.last_failure ? models.find((model) => model.id === status.last_failure && model.status.failed && model.status.value !== 'loaded') : undefined;
	const chosen = generating ?? loading ?? failed ?? loaded.find((model) => model.sparkmoe?.last_loaded) ?? loaded[0];
	if (!chosen) return { state: 'idle', otherLoaded: 0, ...base };
	const row = input.library.find((model) => model.id === chosen.id);
	const live = metrics?.models[chosen.id];
	const state: EngineState =
		chosen === generating ? 'generating' : chosen === reloading ? 'reloading' : chosen === loading ? 'loading' : chosen === failed ? 'failed' : 'loaded';
	return {
		state,
		modelId: chosen.id,
		modelName: row?.display_name ?? chosen.name ?? chosen.id,
		progress: state === 'loading' || state === 'reloading' ? loadFraction(chosen.status) : undefined,
		elapsed: chosen.status.elapsed_s,
		left: chosen.status.left_s,
		tokensPerSecond: live && live.tokens_per_second > 0 ? live.tokens_per_second : undefined,
		usualTokensPerSecond: row?.speed && row.speed.samples > 0 && row.speed.tokens_per_second > 0 ? row.speed.tokens_per_second : undefined,
		writing: state === 'generating' && live?.writing !== false,
		driveBytesPerSecond: live?.paging?.enabled ? live.drive_bytes_per_second : undefined,
		tier: state === 'failed' ? undefined : tierOf(row, live),
		otherLoaded: loaded.filter((model) => model !== chosen).length,
		failure: state === 'failed' ? chosen.sparkmoe?.failure : undefined,
		crashes: state === 'failed' ? chosen.sparkmoe?.crashes : undefined,
		...base
	};
}
