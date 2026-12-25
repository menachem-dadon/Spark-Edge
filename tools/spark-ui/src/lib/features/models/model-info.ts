// What the model screens show about a model, worked out from the library, the live state and Hugging Face.
// Plain functions, so the unit tests can check every case.
import type { CatalogFile, LibraryModel, LoadFailure, LoadProgress, ModelCrashes, ModelMetrics, ModelRecommendation, RuntimeModel, RuntimeStatus } from '$lib/api/types';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

// How a model fits this computer. "slow" means it runs, but reads so much from the drive that it is very slow.
export type Fit = 'ok' | 'tight' | 'ssd' | 'slow';

export interface FitView {
	fit: Fit;
	// Bytes in memory, read from the drive when needed, and memory left free (the empty part of the tier bar).
	ramBytes: number;
	driveBytes: number;
	freeBytes: number;
}

// The memory that models can use: about three quarters of the computer, the rest stays for Windows and the context.
export function usableMemory(totalBytes: number): number {
	return Math.max(0, totalBytes * 0.75);
}

export function isMoe(model: LibraryModel): boolean {
	const meta = model.metadata ?? {};
	return (meta.expert_count ?? 0) > 1 || (meta.expert_bytes ?? 0) > 0;
}

// "35B", "3.3B", "600M": one decimal under 10.
export function formatParams(count: number): string {
	if (count >= 1e9) {
		const value = count / 1e9;
		return `${Number(value.toFixed(value < 10 ? 1 : 0))}B`;
	}
	return `${Math.max(1, Math.round(count / 1e6))}M`;
}

export interface ParamsView {
	moe: boolean;
	total?: string;
	active?: string;
	// The per-layer embedding table, which the published size of a model leaves out.
	ple?: string;
}

export function paramsOf(model: LibraryModel): ParamsView {
	const meta = model.metadata ?? {};
	const moe = isMoe(model);
	const total = meta.params && meta.params > 0 ? formatParams(meta.params) : undefined;
	const active = moe && meta.active_params && meta.active_params > 0 && meta.active_params < (meta.params ?? 0) ? formatParams(meta.active_params) : undefined;
	const ple = meta.ple_params && meta.ple_params > 0 ? formatParams(meta.ple_params) : undefined;
	return { moe, total, active, ple };
}

// A model that can answer in a chat: not a draft file, and not a model that only compares texts (embedding and rerank).
export function forChat(model: Pick<LibraryModel, 'draft_only' | 'purpose'>): boolean {
	return !model.draft_only && !model.purpose;
}

// The quantization in a GGUF file name, such as Q4_K_M or UD-IQ4_NL. The same rule as the manager uses.
const QUANT = /(?:^|[-_.])((?:UD-)?(?:I?Q[1-8](?:_[0-9])?(?:_K)?(?:_[A-Z]{1,3})?|BF16|F16|F32|MXFP4(?:_MOE)?|TQ[12]_0))(?=[-_.]|$)/gi;

export function quantOf(fileName: string): string {
	const base = fileName.split(/[\\/]/).pop() ?? '';
	let found = '';
	for (const match of base.matchAll(QUANT)) found = match[1] ?? found;
	return found.toUpperCase();
}

// What the projector next to a model adds. A projector from before the manager read this counts as vision.
export const canSee = (model: LibraryModel | undefined): boolean => Boolean(model?.mmproj) && model?.projector?.vision !== false;
// What a part adds to a model, for its words and its icon.
export const partKind = (part: { vision: boolean; audio: boolean } | undefined): 'vision' | 'audio' | 'both' => (part?.vision && part.audio ? 'both' : part?.audio ? 'audio' : 'vision');
export const canHear = (model: LibraryModel | undefined): boolean => Boolean(model?.mmproj) && model?.projector?.audio === true;

export interface Capabilities {
	vision: boolean;
	audio: boolean;
	tools: boolean;
	reasoning: boolean;
	mtp: boolean;
}

export function capabilitiesOf(model: LibraryModel): Capabilities {
	const meta = model.metadata ?? {};
	return {
		vision: canSee(model),
		audio: canHear(model),
		tools: meta.supports_tools === true,
		reasoning: meta.supports_reasoning === true,
		mtp: meta.supports_mtp === true || Boolean(model.mtp_model)
	};
}

// The fit of a file of this size on this computer, before it is downloaded or measured.
export function sizeFit(sizeBytes: number, moe: boolean, totalMemoryBytes: number): Fit {
	const usable = usableMemory(totalMemoryBytes);
	if (usable <= 0) return 'ok';
	if (sizeBytes <= usable * 0.8) return 'ok';
	if (sizeBytes <= usable) return 'tight';
	// A mixture of experts streams the experts it needs from the drive. Far beyond memory, most words wait for the drive.
	return moe && sizeBytes <= usable * 4 ? 'ssd' : 'slow';
}

// The fit of a library model. The model page passes the plan of the manager, which knows the real settings.
export function libraryFit(model: LibraryModel, totalMemoryBytes: number, plan?: ModelRecommendation): FitView {
	const size = Math.max(0, model.size_bytes);
	const usable = usableMemory(totalMemoryBytes);
	const moe = isMoe(model);
	if (plan && plan.resident_mib > 0) {
		const ram = Math.min(size, (plan.resident_mib + (plan.fits_in_ram ? plan.expert_mib : plan.cache_mib)) * MIB);
		const drive = plan.fits_in_ram ? 0 : Math.max(0, size - ram);
		const fit: Fit = plan.fits_in_ram ? (plan.memory_fit === 'limited' ? 'tight' : 'ok') : moe ? 'ssd' : 'slow';
		return { fit, ramBytes: ram, driveBytes: drive, freeBytes: drive > 0 ? 0 : Math.max(0, usable - ram) };
	}
	const bySize = sizeFit(size, moe, totalMemoryBytes);
	if (bySize === 'ok' || bySize === 'tight') return { fit: bySize, ramBytes: size, driveBytes: 0, freeBytes: Math.max(0, usable - size) };
	// Through the drive: the always-needed weights and an expert cache stay in memory, the other experts are read when needed.
	const resident = model.metadata?.resident_bytes ?? size * 0.1;
	const fit: Fit = moe && resident < usable ? 'ssd' : 'slow';
	const ram = Math.min(size, Math.max(resident, usable * 0.8));
	return { fit, ramBytes: ram, driveBytes: Math.max(0, size - ram), freeBytes: 0 };
}

// The file the discover list marks as recommended: a 4-bit file that fits, else the largest that fits, else the smallest.
export function recommendedFile(files: readonly CatalogFile[], moe: boolean, totalMemoryBytes: number): CatalogFile | undefined {
	if (files.length === 0) return undefined;
	const fitting = files.filter((file) => sizeFit(file.size_bytes, moe, totalMemoryBytes) !== 'slow');
	const largest = (list: readonly CatalogFile[]) => list.reduce<CatalogFile | undefined>((best, file) => (!best || file.size_bytes > best.size_bytes ? file : best), undefined);
	const fourBit = fitting.filter((file) => /(^|-)I?Q4/.test(file.quant));
	return largest(fourBit) ?? largest(fitting) ?? files.reduce((best, file) => (file.size_bytes < best.size_bytes ? file : best));
}

export type ModelsTab = 'library' | 'discover' | 'downloads';
export type LibraryFilter = 'all' | 'favorites' | 'loaded' | 'vision' | 'tools';
export type LibrarySort = 'recent' | 'name' | 'size';

export function runtimeStatus(runtime: readonly RuntimeModel[], id: string): RuntimeStatus | 'failed' {
	const model = runtime.find((entry) => entry.id === id);
	if (!model) return 'unloaded';
	if (model.status.failed && model.status.value !== 'loaded') return 'failed';
	return model.status.value;
}

export type FailureKey = 'failure.architecture' | 'failure.memory' | 'failure.file' | 'failure.setting' | 'failure.settingAny' | 'failure.crashed' | 'failure.crashedSafe' | 'failure.crashedMemory' | 'failure.other';

// The reason of a failed load or of a crash, as a message and its values.
export function failureMessage(failure: LoadFailure | undefined, crashes?: ModelCrashes): { key: FailureKey; params: Record<string, string> } {
	if (crashes?.safe_mode) return { key: 'failure.crashedSafe', params: {} };
	if (failure?.crashed) return { key: failure.code === 'memory' ? 'failure.crashedMemory' : 'failure.crashed', params: {} };
	switch (failure?.code) {
		case 'architecture':
			return { key: 'failure.architecture', params: { type: failure.detail || '?' } };
		case 'memory':
			return { key: 'failure.memory', params: {} };
		case 'file':
			return { key: 'failure.file', params: {} };
		case 'setting':
			return failure.detail ? { key: 'failure.setting', params: { setting: failure.detail } } : { key: 'failure.settingAny', params: {} };
		default:
			return { key: 'failure.other', params: {} };
	}
}

export function isLoaded(status: RuntimeStatus | 'failed'): boolean {
	return status === 'loaded' || status === 'sleeping';
}

export function filterModels(models: readonly LibraryModel[], filter: LibraryFilter, query: string, runtime: readonly RuntimeModel[]): LibraryModel[] {
	const needle = query.trim().toLocaleLowerCase();
	return models.filter((model) => {
		if (model.draft_only) return false;
		if (needle && !`${model.display_name} ${model.path}`.toLocaleLowerCase().includes(needle)) return false;
		switch (filter) {
			case 'favorites':
				return model.favorite;
			case 'loaded':
				return isLoaded(runtimeStatus(runtime, model.id));
			case 'vision':
				return capabilitiesOf(model).vision;
			case 'tools':
				return capabilitiesOf(model).tools;
			default:
				return true;
		}
	});
}

// The order does not depend on what is loaded now, so a model that loads does not move the others (wave UI-8.4).
export function sortModels(models: readonly LibraryModel[], sort: LibrarySort, collator: Intl.Collator): LibraryModel[] {
	const byName = (a: LibraryModel, b: LibraryModel) => collator.compare(a.display_name, b.display_name);
	const list = [...models];
	if (sort === 'name') return list.sort(byName);
	if (sort === 'size') return list.sort((a, b) => b.size_bytes - a.size_bytes || byName(a, b));
	// Recent: the last request time, then favorites.
	return list.sort((a, b) => (b.last_used ?? 0) - (a.last_used ?? 0) || Number(b.favorite) - Number(a.favorite) || byName(a, b));
}

// The models that are loaded or loading, for the "Loaded now" area above the list.
export function inUse(models: readonly LibraryModel[], runtime: readonly RuntimeModel[]): LibraryModel[] {
	return models.filter((model) => {
		const status = runtimeStatus(runtime, model.id);
		return status === 'loading' || isLoaded(status);
	});
}

// Loading steps, as far as the engine reports them.
export type LoadStep = 'metadata' | 'allocate' | 'weights' | 'extras' | 'experts' | 'warmup';
export type StepState = 'done' | 'now' | 'todo';

export interface StepView {
	step: LoadStep;
	state: StepState;
	// Percent of the step, while it runs and the engine reports it.
	percent?: number;
}

export function loadSteps(progress: LoadProgress | undefined, moe: boolean): StepView[] {
	const stages = progress?.stages ?? ['text_model'];
	const hasExtras = stages.some((stage) => stage !== 'text_model');
	const steps: LoadStep[] = ['metadata', 'allocate', 'weights'];
	if (moe) steps.push('experts');
	else if (hasExtras) steps.push('extras');
	steps.push('warmup');
	let current: LoadStep;
	let percent: number | undefined;
	if (!progress) current = 'metadata';
	else {
		const value = Math.min(1, Math.max(0, progress.value));
		const index = stages.indexOf(progress.current);
		const last = index === stages.length - 1;
		if (progress.current === 'text_model' && value === 0) current = 'allocate';
		else if (progress.current === 'text_model' && value < 1) {
			current = 'weights';
			percent = Math.round(value * 100);
		} else if (last && value >= 1) current = 'warmup';
		else if (moe) current = 'experts';
		else {
			current = 'extras';
			percent = progress.current === 'text_model' ? 0 : Math.round(value * 100);
		}
	}
	const at = steps.indexOf(current);
	return steps.map((step, index) => ({ step, state: index < at ? 'done' : index === at ? 'now' : 'todo', percent: index === at ? percent : undefined }));
}

// Tokens per second of a loaded model, when the engine measured one.
export function speedOf(metrics: ModelMetrics | undefined): number | undefined {
	return metrics && metrics.tokens_per_second > 0 ? metrics.tokens_per_second : undefined;
}

// Where the model sits: the whole bar is the size of the model (wave UI-8.4). The graphics card part comes from the
// drive part first, as the expert cache there saves reads from the drive.
export interface MemoryParts {
	vram: number;
	ram: number;
	drive: number;
	// Memory left for the rest of the computer after the model loads; 0 when the model reads from the drive.
	free: number;
	usable: number;
}

export function memoryParts(fit: FitView, sizeBytes: number, totalMemoryBytes: number, vramBytes = 0): MemoryParts {
	const size = Math.max(0, sizeBytes);
	const vram = Math.min(Math.max(0, vramBytes), size);
	const drive = Math.min(Math.max(0, fit.driveBytes - vram), size - vram);
	const ram = size - vram - drive;
	const usable = usableMemory(totalMemoryBytes);
	return { vram, ram, drive, usable, free: drive > 0 ? 0 : Math.max(0, usable - ram) };
}

// The measured writing speed of a model: the average the manager keeps, or the speed of the engine now.
export function measuredSpeed(model: Pick<LibraryModel, 'speed'>, metrics?: ModelMetrics): { speed: number; samples: number } | undefined {
	const saved = model.speed;
	if (saved && saved.tokens_per_second > 0 && saved.samples > 0) return { speed: saved.tokens_per_second, samples: saved.samples };
	const now = speedOf(metrics);
	return now ? { speed: now, samples: 0 } : undefined;
}

export function gib(bytes: number): number {
	return bytes / GIB;
}
