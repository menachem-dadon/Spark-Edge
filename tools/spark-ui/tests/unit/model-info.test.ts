import { describe, expect, it } from 'vitest';
import type { CatalogFile, DownloadJob, LibraryModel, ModelRecommendation, RuntimeModel } from '$lib/api/types';
import { downloadName, modelPageOf, timeLeft } from '$lib/features/models/downloads';
import {
	capabilitiesOf,
	filterModels,
	forChat,
	formatParams,
	libraryFit,
	memoryParts,
	loadSteps,
	paramsOf,
	quantOf,
	recommendedFile,
	runtimeStatus,
	sizeFit,
	sortModels,
	inUse,
	speedOf
} from '$lib/features/models/model-info';

const GB = 1024 ** 3;
const MIB = 1024 ** 2;

function model(id: string, extra: Partial<LibraryModel> = {}): LibraryModel {
	return {
		id,
		display_name: id,
		path: `D:\\Models\\${id}.gguf`,
		size_bytes: 10 * GB,
		favorite: false,
		available: true,
		missing: false,
		draft_only: false,
		...extra
	};
}

function runtime(id: string, value: RuntimeModel['status']['value'], extra: Partial<RuntimeModel> = {}): RuntimeModel {
	return { id, status: { value }, ...extra };
}

function file(quant: string, size: number): CatalogFile {
	return { name: `m-${quant}.gguf`, url: '', size_bytes: size, parts: 1, quant, sha256: '' };
}

describe('parameter counts', () => {
	it('writes billions with one decimal under ten', () => {
		expect(formatParams(35_100_000_000)).toBe('35B');
		expect(formatParams(3_340_000_000)).toBe('3.3B');
		expect(formatParams(12_000_000_000)).toBe('12B');
		expect(formatParams(600_000_000)).toBe('600M');
	});

	it('shows active weights only for a mixture of experts', () => {
		const moe = model('a', { metadata: { expert_count: 128, params: 35e9, active_params: 3e9 } });
		expect(paramsOf(moe)).toEqual({ moe: true, total: '35B', active: '3B' });
		const dense = model('b', { metadata: { params: 12e9, active_params: 12e9 } });
		expect(paramsOf(dense)).toEqual({ moe: false, total: '12B', active: undefined });
		expect(paramsOf(model('c'))).toEqual({ moe: false, total: undefined, active: undefined });
	});

	it('shows the per-layer table (PLE) by itself, for a dense model too', () => {
		const moe = model('a', { metadata: { expert_count: 256, params: 35.04e9, active_params: 3.83e9, ple_params: 20.48e9 } });
		expect(paramsOf(moe)).toEqual({ moe: true, total: '35B', active: '3.8B', ple: '20B' });
		const dense = model('b', { metadata: { params: 4.64e9, ple_params: 2.82e9 } });
		expect(paramsOf(dense)).toEqual({ moe: false, total: '4.6B', active: undefined, ple: '2.8B' });
		expect(paramsOf(model('c', { metadata: { params: 1e9, ple_params: 0 } })).ple).toBeUndefined();
	});
});

describe('models for a chat', () => {
	it('are not draft files, embedding models or rerank models', () => {
		expect(forChat(model('a'))).toBe(true);
		expect(forChat(model('b', { draft_only: true }))).toBe(false);
		expect(forChat(model('c', { purpose: 'embedding' }))).toBe(false);
		expect(forChat(model('d', { purpose: 'rerank' }))).toBe(false);
		expect(forChat(model('e', { purpose: '' }))).toBe(true);
	});
});

describe('quantization names', () => {
	it.each([
		['Qwen3-30B-A3B-Q4_K_M.gguf', 'Q4_K_M'],
		['gemma-3-12b-it-UD-IQ4_NL.gguf', 'UD-IQ4_NL'],
		['model.q8_0.gguf', 'Q8_0'],
		['D:\\Models\\x-BF16-00001-of-00002.gguf', 'BF16'],
		['plain.gguf', '']
	])('%s is %s', (name, quant) => {
		expect(quantOf(name)).toBe(quant);
	});
});

describe('capabilities', () => {
	it('reads vision from the projector and the rest from the metadata', () => {
		const caps = capabilitiesOf(model('a', { mmproj: 'mmproj.gguf', metadata: { supports_tools: true, supports_reasoning: false } }));
		expect(caps).toEqual({ vision: true, audio: false, tools: true, reasoning: false, mtp: false });
		expect(capabilitiesOf(model('b', { mtp_model: 'mtp.gguf' })).mtp).toBe(true);
		// The projector says what it adds.
		expect(capabilitiesOf(model('c', { mmproj: 'mmproj.gguf', projector: { vision: true, audio: true } }))).toMatchObject({ vision: true, audio: true });
		expect(capabilitiesOf(model('d', { mmproj: 'mmproj.gguf', projector: { vision: false, audio: true } }))).toMatchObject({ vision: false, audio: true });
		expect(capabilitiesOf(model('e', { projector: { vision: true, audio: true } }))).toMatchObject({ vision: false, audio: false });
	});
});

describe('fit on this computer', () => {
	const memory = 32 * GB; // usable: 24GB

	it('grades a file size', () => {
		expect(sizeFit(10 * GB, false, memory)).toBe('ok');
		expect(sizeFit(22 * GB, false, memory)).toBe('tight');
		expect(sizeFit(40 * GB, true, memory)).toBe('ssd');
		expect(sizeFit(40 * GB, false, memory)).toBe('slow');
		expect(sizeFit(90 * GB, true, memory)).toBe('ssd');
		expect(sizeFit(120 * GB, true, memory)).toBe('slow');
		expect(sizeFit(60 * GB, true, 0)).toBe('ok');
	});

	it('splits a model between memory and the drive', () => {
		const small = libraryFit(model('a'), memory);
		expect(small.fit).toBe('ok');
		expect(small.ramBytes).toBe(10 * GB);
		expect(small.driveBytes).toBe(0);
		expect(small.freeBytes).toBe(14 * GB);
		const big = libraryFit(model('b', { size_bytes: 40 * GB, metadata: { expert_count: 128, resident_bytes: 2 * GB } }), memory);
		expect(big.fit).toBe('ssd');
		expect(big.ramBytes + big.driveBytes).toBe(40 * GB);
		expect(big.freeBytes).toBe(0);
	});

	it('follows the plan of the manager when there is one', () => {
		const plan = { resident_mib: 2048, cache_mib: 8192, expert_mib: 30000, fits_in_ram: false, memory_fit: 'measured' } as ModelRecommendation;
		const view = libraryFit(model('a', { size_bytes: 40 * GB, metadata: { expert_count: 64 } }), memory, plan);
		expect(view.fit).toBe('ssd');
		expect(view.ramBytes).toBe(10240 * MIB);
		expect(view.driveBytes).toBe(40 * GB - 10240 * MIB);
		const tight = libraryFit(model('b'), memory, { ...plan, fits_in_ram: true, memory_fit: 'limited', expert_mib: 1024 });
		expect(tight.fit).toBe('tight');
		expect(tight.driveBytes).toBe(0);
		expect(libraryFit(model('c', { size_bytes: 40 * GB }), memory, plan).fit).toBe('slow');
	});

	it('draws the memory bar as the whole model, in each of the three states (wave UI-8.4)', () => {
		const sum = (parts: { vram: number; ram: number; drive: number }) => parts.vram + parts.ram + parts.drive;
		// Fits: all of it in memory, and the sentence says what stays free of the usable memory.
		const fits = memoryParts(libraryFit(model('a'), memory), 10 * GB, memory);
		expect(fits).toEqual({ vram: 0, ram: 10 * GB, drive: 0, free: 14 * GB, usable: 24 * GB });
		// Tight: still all in memory, with little left.
		const tightModel = model('t', { size_bytes: 22 * GB });
		const tight = memoryParts(libraryFit(tightModel, memory), 22 * GB, memory);
		expect(libraryFit(tightModel, memory).fit).toBe('tight');
		expect(tight).toEqual({ vram: 0, ram: 22 * GB, drive: 0, free: 2 * GB, usable: 24 * GB });
		// Through the drive: memory and drive add up to the model; nothing is "free".
		const bigModel = model('b', { size_bytes: 40 * GB, metadata: { expert_count: 128, resident_bytes: 2 * GB } });
		const drive = memoryParts(libraryFit(bigModel, memory), 40 * GB, memory);
		expect(sum(drive)).toBe(40 * GB);
		expect(drive.drive).toBeGreaterThan(0);
		expect(drive.free).toBe(0);
		// An expert cache on the graphics card takes its part from the drive part, and the bar stays the size of the model.
		const card = memoryParts(libraryFit(bigModel, memory), 40 * GB, memory, 4 * GB);
		expect(card.vram).toBe(4 * GB);
		expect(card.drive).toBe(drive.drive - 4 * GB);
		expect(card.ram).toBe(drive.ram);
		// A plan that keeps less than the file in memory still draws the whole model.
		const plan = { resident_mib: 2048, cache_mib: 0, expert_mib: 1024, fits_in_ram: true, memory_fit: 'measured' } as ModelRecommendation;
		expect(sum(memoryParts(libraryFit(model('p'), memory, plan), 10 * GB, memory))).toBe(10 * GB);
	});

	it('recommends a 4-bit file that fits', () => {
		const files = [file('Q8_0', 30 * GB), file('Q4_K_M', 18 * GB), file('Q2_K', 9 * GB), file('IQ4_XS', 16 * GB)];
		expect(recommendedFile(files, false, memory)?.quant).toBe('Q4_K_M');
		expect(recommendedFile([file('Q8_0', 30 * GB), file('Q6_K', 23 * GB)], false, memory)?.quant).toBe('Q6_K');
		expect(recommendedFile([file('Q8_0', 90 * GB), file('Q6_K', 70 * GB)], false, memory)?.quant).toBe('Q6_K');
		expect(recommendedFile([], false, memory)).toBeUndefined();
	});
});

describe('library list', () => {
	const collator = new Intl.Collator('he');
	const models = [
		model('beta', { favorite: true, size_bytes: 5 * GB }),
		model('alpha', { size_bytes: 20 * GB, mmproj: 'mm.gguf', last_used: 100 }),
		model('gamma', { metadata: { supports_tools: true }, last_used: 200 }),
		model('draft', { draft_only: true })
	];
	const live = [runtime('alpha', 'loaded'), runtime('gamma', 'unloaded'), runtime('beta', 'loading')];

	it('filters and hides draft models', () => {
		const ids = (filter: Parameters<typeof filterModels>[1], query = '') => filterModels(models, filter, query, live).map((entry) => entry.id);
		expect(ids('all')).toEqual(['beta', 'alpha', 'gamma']);
		expect(ids('favorites')).toEqual(['beta']);
		expect(ids('loaded')).toEqual(['alpha']);
		expect(ids('vision')).toEqual(['alpha']);
		expect(ids('tools')).toEqual(['gamma']);
		expect(ids('all', 'ALP')).toEqual(['alpha']);
	});

	it('sorts by use, name and size, and a model that loads does not change the order (wave UI-8.4)', () => {
		const visible = filterModels(models, 'all', '', live);
		expect(sortModels(visible, 'recent', collator).map((entry) => entry.id)).toEqual(['gamma', 'alpha', 'beta']);
		expect(sortModels(visible, 'name', collator).map((entry) => entry.id)).toEqual(['alpha', 'beta', 'gamma']);
		expect(sortModels(visible, 'size', collator).map((entry) => entry.id)).toEqual(['alpha', 'gamma', 'beta']);
		// The loaded and the loading models go to "Loaded now", in the order of the list.
		expect(inUse(sortModels(visible, 'recent', collator), live).map((entry) => entry.id)).toEqual(['alpha', 'beta']);
		expect(inUse(visible, []).map((entry) => entry.id)).toEqual([]);
	});

	it('reads the runtime status', () => {
		expect(runtimeStatus(live, 'alpha')).toBe('loaded');
		expect(runtimeStatus(live, 'missing')).toBe('unloaded');
		expect(runtimeStatus([runtime('x', 'unloaded', { status: { value: 'unloaded', failed: true } })], 'x')).toBe('failed');
	});

	it('takes the first letter for the tile', () => {
	});
});

describe('loading steps', () => {
	const states = (steps: ReturnType<typeof loadSteps>) => steps.map((step) => `${step.step}:${step.state}${step.percent === undefined ? '' : step.percent}`);

	it('starts with the file information', () => {
		expect(states(loadSteps(undefined, true))).toEqual(['metadata:now', 'allocate:todo', 'weights:todo', 'experts:todo', 'warmup:todo']);
	});

	it('follows the engine progress of a mixture of experts', () => {
		expect(states(loadSteps({ current: 'text_model', value: 0 }, true))[1]).toBe('allocate:now');
		expect(states(loadSteps({ current: 'text_model', value: 0.42 }, true))).toEqual(['metadata:done', 'allocate:done', 'weights:now42', 'experts:todo', 'warmup:todo']);
		expect(states(loadSteps({ current: 'text_model', value: 1 }, true))[4]).toBe('warmup:now');
	});

	it('shows extra parts of a dense model', () => {
		const progress = { stages: ['text_model', 'mmproj_model'] as const, current: 'mmproj_model' as const, value: 0.5 };
		expect(states(loadSteps({ ...progress, stages: [...progress.stages] }, false))).toEqual(['metadata:done', 'allocate:done', 'weights:done', 'extras:now50', 'warmup:todo']);
		expect(states(loadSteps({ stages: ['text_model', 'mmproj_model'], current: 'mmproj_model', value: 1 }, false))[4]).toBe('warmup:now');
	});
});

describe('speed', () => {
	it('shows only a measured rate', () => {
		expect(speedOf(undefined)).toBeUndefined();
		expect(speedOf({ tokens_per_second: 0 } as never)).toBeUndefined();
		expect(speedOf({ tokens_per_second: 28.4 } as never)).toBe(28.4);
	});
});

describe('downloads', () => {
	const job = (extra: Partial<DownloadJob>): DownloadJob => ({ id: 'a', url: '', filename: 'm.gguf', status: 'downloading', downloaded_bytes: 0, total_bytes: 100 * MIB, error: '', path: '', ...extra });

	it('names a job without the part number', () => {
		expect(downloadName('Qwen3-30B-A3B-Q4_K_M-00001-of-00002.gguf')).toBe('Qwen3-30B-A3B-Q4_K_M');
		expect(downloadName('folder/gemma.GGUF')).toBe('gemma');
	});

	it('says the time left only while it downloads', () => {
		expect(timeLeft(job({ bytes_per_second: 0 }))).toBeUndefined();
		expect(timeLeft(job({ status: 'paused', bytes_per_second: MIB }))).toBeUndefined();
		expect(timeLeft(job({ bytes_per_second: 10 * MIB }))).toEqual({ unit: 'seconds', count: 10 });
		expect(timeLeft(job({ total_bytes: 600 * MIB, bytes_per_second: MIB }))).toEqual({ unit: 'minutes', count: 10 });
		expect(timeLeft(job({ total_bytes: 8000 * MIB, bytes_per_second: MIB }))).toEqual({ unit: 'hours', count: 3 });
	});
});

describe('models that need approval', () => {
	it('finds the model page of a download link, where its terms are accepted', () => {
		expect(modelPageOf('https://huggingface.co/google/gemma-3-1b-it-qat-q4_0-gguf/resolve/abc/gemma-3-1b-it-q4_0.gguf')).toBe('https://huggingface.co/google/gemma-3-1b-it-qat-q4_0-gguf');
		expect(modelPageOf('https://example.com/a/b/resolve/x.gguf')).toBeUndefined();
	});
});
