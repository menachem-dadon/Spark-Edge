import { describe, expect, it } from 'vitest';
import type { LibraryModel, ModelMetrics, ModelNeed } from '$lib/api/types';
import { division, judge, leastExperts, libraryFit, sizeFit, usableMemory, type Weights } from '$lib/features/models/fit';
import { divisionWords, memoryWords } from '$lib/features/models/fit-words';
import { translate, type MessageKey, type Params } from '$lib/i18n';

const GB = 1024 ** 3;
const PC = 16 * GB; // usable: 12GB
const t = (key: MessageKey, params?: Params) => translate('en', key, params);

const weights = (patch: Partial<Weights>): Weights => ({ size: patch.resident ?? 0, resident: 0, experts: 0, leastExperts: 0, work: GB, table: 0, ...patch });

function model(size: number, need?: Partial<ModelNeed>, extra: Partial<LibraryModel> = {}): LibraryModel {
	return {
		id: 'm', display_name: 'M', path: 'D:/m.gguf', size_bytes: size, favorite: false, available: true, missing: false, draft_only: false,
		...(need && { need: { resident_bytes: size, expert_bytes: 0, context_bytes: GB / 2, work_bytes: GB / 2, cache_bytes: 0, table_bytes: 0, measured: false, ...need } }),
		...extra
	};
}

describe('the four states', () => {
	it('takes three quarters of the computer as the memory of models', () => {
		expect(usableMemory(PC)).toBe(12 * GB);
	});

	it.each([
		['with room to spare', 8, 'ok'],
		['at the edge of the first state', 8.6, 'ok'],
		['almost full', 9, 'tight'],
		['exactly full', 11, 'tight'],
		['too large', 11.1, 'none']
	])('a dense model %s', (_name, size, fit) => {
		const view = judge(weights({ resident: size * GB }), PC);
		expect(view.fit).toBe(fit);
		expect(view.driveBytes).toBe(0);
		expect(view.share).toBe(1);
	});

	it('says how much memory a dense model misses', () => {
		const view = judge(weights({ resident: 19.7 * GB }), PC);
		expect(view).toMatchObject({ fit: 'none', why: 'memory', memoryBytes: 12 * GB });
		expect(view.missingBytes / GB).toBeCloseTo(8.7);
		expect(memoryWords(view, 'en', t)).toBe('8.7GB of memory is missing');
	});

	it('does not refuse a dense model for a table that is read one row at a time', () => {
		expect(judge(weights({ resident: 13 * GB, table: 2 * GB }), PC).fit).toBe('tight');
		expect(judge(weights({ resident: 13 * GB, table: GB / 2 }), PC).fit).toBe('none');
	});

	it('trusts a speed that was measured more than the estimate', () => {
		expect(judge(weights({ resident: 13 * GB, speed: 3 }), PC).fit).toBe('tight');
		expect(judge(weights({ resident: 13 * GB, speed: 0.4 }), PC).fit).toBe('none');
	});

	it('reads the experts of a large mixture from the SSD, and still says how much memory it takes', () => {
		const view = judge(weights({ size: 20 * GB, resident: 3 * GB, experts: 17 * GB, leastExperts: GB, speed: 3 }), PC);
		expect(view).toMatchObject({ fit: 'ssd', memoryBytes: 5 * GB, driveBytes: 16 * GB, missingBytes: 0 });
		expect(division(view)).toEqual({ memory: 20, card: 0, drive: 80 });
		expect(memoryWords(view, 'en', t)).toBe('5GB of 12GB');
		expect(divisionWords(view, t)).toBe('20% in memory, 80% on the SSD');
	});

	it('treats a small mixture that fits whole like a dense model', () => {
		const small = judge(weights({ size: 5 * GB, resident: GB, experts: 4 * GB, leastExperts: GB / 2, speed: 9 }), PC);
		expect(small).toMatchObject({ fit: 'ok', memoryBytes: 6 * GB, driveBytes: 0, share: 1 });
		expect(memoryWords(small, 'en', t)).toBe('6GB of 12GB');
		expect(divisionWords(small, t)).toBe('');
		expect(judge(weights({ size: 10 * GB, resident: GB, experts: 9 * GB, leastExperts: GB }), PC).fit).toBe('tight');
	});

	it('refuses a mixture whose fixed part does not fit, or that is too slow', () => {
		const fixed = judge(weights({ size: 90 * GB, resident: 13 * GB, experts: 77 * GB, leastExperts: GB }), PC);
		expect(fixed).toMatchObject({ fit: 'none', why: 'fixed', missingBytes: 3 * GB });
		expect(memoryWords(fixed, 'en', t)).toBe('3GB of memory is missing for the fixed part');
		const slow = judge(weights({ size: 60 * GB, resident: 3 * GB, experts: 57 * GB, leastExperts: GB, speed: 0.5 }), PC);
		expect(slow).toMatchObject({ fit: 'none', why: 'slow', missingBytes: 0 });
		expect(memoryWords(slow, 'en', t)).toBe('Too slow, under a token per second');
	});

	it('says nothing before the memory of the computer is known', () => {
		const view = judge(weights({ resident: 40 * GB }), 0);
		expect(view.fit).toBe('ok');
		expect(memoryWords(view, 'en', t)).toBe('');
	});

	it('grades a file that is not here yet by its size', () => {
		expect(sizeFit(8 * GB, false, PC)).toBe('ok');
		expect(sizeFit(10 * GB, false, PC)).toBe('tight');
		expect(sizeFit(20 * GB, false, PC)).toBe('none');
		expect(sizeFit(20 * GB, true, PC)).toBe('ssd');
		expect(sizeFit(5 * GB, true, PC)).toBe('ok');
		expect(sizeFit(60 * GB, true, PC)).toBe('none');
		expect(sizeFit(60 * GB, true, 0)).toBe('ok');
	});

	it('keeps at least twice the experts of a word in memory', () => {
		expect(leastExperts(17 * GB, 8, 128)).toBeCloseTo((2 * 17 * GB * 8) / 128);
		expect(leastExperts(GB / 4)).toBe(GB / 4);
		expect(leastExperts(4 * GB, 1, 256)).toBe(GB / 2);
	});
});

describe('a model of the library', () => {
	const moe = { expert_count: 128, expert_used_count: 8, resident_bytes: 2 * GB, expert_bytes: 18 * GB };

	it('uses what the manager found, or what the file says', () => {
		expect(libraryFit(model(6 * GB, {}), PC)).toMatchObject({ fit: 'ok', memoryBytes: 7 * GB });
		expect(libraryFit(model(6 * GB), PC).fit).toBe('ok');
		expect(libraryFit(model(20 * GB, undefined, { metadata: moe }), PC).fit).toBe('ssd');
		expect(libraryFit(model(20 * GB), PC).fit).toBe('none');
	});

	it('shows what it really takes while it is loaded', () => {
		const paging = { enabled: true, process_rss_bytes: 7 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 4 * GB, cache_limit_bytes: 4 * GB, resident_experts: 10, bytes_read: 1 };
		const view = libraryFit(model(20 * GB, undefined, { metadata: moe }), PC, { metrics: { generating: false, requests: 1, paging } as unknown as ModelMetrics });
		expect(view).toMatchObject({ fit: 'ssd', memoryBytes: 7 * GB });
		expect(division(view)).toEqual({ memory: 30, card: 0, drive: 70 });
	});

	it('remembers what it took when it was loaded last', () => {
		const view = libraryFit(model(20 * GB, undefined, { metadata: moe, memory: { bytes: 6.5 * GB, cache_bytes: 3 * GB } }), PC);
		expect(view.memoryBytes).toBe(6.5 * GB);
		expect(division(view)).toEqual({ memory: 25, card: 0, drive: 75 });
	});

	it('gives the graphics card its part of the SSD', () => {
		const view = libraryFit(model(20 * GB, undefined, { metadata: moe }), PC, { vramBytes: 4 * GB });
		const without = libraryFit(model(20 * GB, undefined, { metadata: moe }), PC);
		expect(view.vramBytes).toBe(4 * GB);
		expect(view.driveBytes).toBe(without.driveBytes - 4 * GB);
		const parts = division(view);
		expect(parts.memory + parts.card + parts.drive).toBe(100);
		expect(divisionWords(view, t)).toContain('% on the graphics card');
	});
});
