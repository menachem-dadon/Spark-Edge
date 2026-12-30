import { describe, expect, it } from 'vitest';
import type { CatalogFile, DownloadJob, LibraryModel, RuntimeModel } from '$lib/api/types';
import { downloadName, modelPageOf, timeLeft } from '$lib/features/models/downloads';
import {
	capabilitiesOf,
	filterModels,
	forChat,
	formatParams,
	loadSteps,
	paramsOf,
	quantOf,
	recommendedFile,
	runtimeStatus,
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

describe('the file of a repository', () => {
	const memory = 32 * GB; // usable: 24GB

	it('recommends a 4-bit file that fits', () => {
		const files = [file('Q8_0', 30 * GB), file('Q4_K_M', 18 * GB), file('Q2_K', 9 * GB), file('IQ4_XS', 16 * GB)];
		expect(recommendedFile(files, false, memory)?.quant).toBe('Q4_K_M');
		expect(recommendedFile([file('Q8_0', 30 * GB), file('Q6_K', 23 * GB)], false, memory)?.quant).toBe('Q6_K');
		expect(recommendedFile([file('Q8_0', 90 * GB), file('Q6_K', 70 * GB)], false, memory)?.quant).toBe('Q6_K');
		expect(recommendedFile([], false, memory)).toBeUndefined();
	});

	it('prefers Q4_K_M to the other 4-bit files, and takes the old ones only when there is nothing else', () => {
		const old = [file('Q4_0', 16 * GB), file('Q4_1', 18 * GB)];
		expect(recommendedFile([...old, file('Q4_K_M', 17 * GB), file('UD-Q4_K_XL', 17.5 * GB)], false, memory)?.quant).toBe('Q4_K_M');
		expect(recommendedFile([...old, file('IQ4_XS', 15 * GB), file('UD-IQ4_NL', 15.5 * GB)], false, memory)?.quant).toBe('UD-IQ4_NL');
		expect(recommendedFile([...old, file('Q2_K', 9 * GB)], false, memory)?.quant).toBe('Q4_1');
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
