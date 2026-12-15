// What the engine strip shows, worked out from the live state. Plain functions, so the tests can check every case.
import type { LibraryModel, LiveMetrics, LoadProgress, ManagerStatus, ModelMetrics, RuntimeModel } from '$lib/api/types';

export type EngineState = 'offline' | 'starting' | 'stopped' | 'idle' | 'loading' | 'loaded' | 'generating' | 'failed';

export interface EngineView {
	state: EngineState;
	// The model the strip is about, when there is one.
	modelId?: string;
	modelName?: string;
	// Load progress from 0 to 1, while a model loads.
	progress?: number;
	tokensPerSecond?: number;
	driveBytesPerSecond?: number;
	// Memory of the whole computer.
	memoryUsedBytes?: number;
	memoryTotalBytes?: number;
	// How the model is split between memory and the drive.
	tier?: { ramBytes: number; driveBytes: number; throughDrive: boolean };
	// More models are loaded than the one shown.
	otherLoaded: number;
}

// The share of the load that the stages after the main model take, each (the same split as the chat UI).
const TAIL_SHARE = 0.1;

export function loadFraction(progress: LoadProgress | undefined): number {
	if (!progress) return 0;
	const stages = progress.stages ?? [];
	const value = Math.min(1, Math.max(0, progress.value));
	const tail = Math.max(stages.length - 1, 0);
	const ceiling = 1 - tail * TAIL_SHARE;
	const index = stages.indexOf(progress.current);
	if (index <= 0) return value * ceiling;
	return ceiling + (index - 1 + value) * TAIL_SHARE;
}

// How a loaded model is split between memory and the drive.
export function tierOf(library: LibraryModel | undefined, metrics: ModelMetrics | undefined): EngineView['tier'] {
	if (!library) return undefined;
	const meta = library.metadata ?? {};
	const size = library.size_bytes || 0;
	const paging = metrics?.paging;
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
	if (status.phase === 'starting') return { state: 'starting', otherLoaded: 0 };
	if (status.phase !== 'ready') return { state: 'stopped', otherLoaded: 0 };
	const memory = metrics?.memory;
	const base = memory && memory.total_bytes > 0 ? { memoryUsedBytes: memory.total_bytes - memory.available_bytes, memoryTotalBytes: memory.total_bytes } : {};
	const running = models.filter((model) => ['loaded', 'loading', 'sleeping'].includes(model.status.value) || model.status.failed);
	const generating = running.find((model) => metrics?.models[model.id]?.generating);
	const loading = running.find((model) => model.status.value === 'loading');
	const loaded = running.filter((model) => model.status.value === 'loaded' || model.status.value === 'sleeping');
	const failed = running.find((model) => model.status.failed && model.status.value !== 'loaded');
	const chosen = generating ?? loading ?? loaded.find((model) => model.sparkmoe?.last_loaded) ?? loaded[0] ?? failed;
	if (!chosen) return { state: 'idle', otherLoaded: 0, ...base };
	const row = input.library.find((model) => model.id === chosen.id);
	const live = metrics?.models[chosen.id];
	const state: EngineState = chosen === generating ? 'generating' : chosen === loading ? 'loading' : chosen === failed ? 'failed' : 'loaded';
	return {
		state,
		modelId: chosen.id,
		modelName: row?.display_name ?? chosen.name ?? chosen.id,
		progress: state === 'loading' ? loadFraction(chosen.status.progress) : undefined,
		tokensPerSecond: live && live.tokens_per_second > 0 ? live.tokens_per_second : undefined,
		driveBytesPerSecond: live?.paging?.enabled ? live.drive_bytes_per_second : undefined,
		tier: state === 'failed' ? undefined : tierOf(row, live),
		otherLoaded: loaded.filter((model) => model !== chosen).length,
		...base
	};
}
