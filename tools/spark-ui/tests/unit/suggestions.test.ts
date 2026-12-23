import { describe, expect, it } from 'vitest';
import type { LibraryModel } from '$lib/api/types';
import { drawOrder, installed, PLACES, shuffled, suggestionsFor } from '$lib/features/models/suggestions';

const GB = 1024 ** 3;
const NVME = 2e9;

function model(name: string, params = 0, extra: Partial<LibraryModel> = {}): LibraryModel {
	return {
		id: name.toLowerCase(), display_name: name, path: `D:\\Models\\${name}.gguf`, size_bytes: GB, favorite: false, available: true, missing: false, draft_only: false,
		metadata: params ? { params } : {}, ...extra
	};
}

// Always the last place, so the order stays as it is written.
const asWritten = (below: number) => below - 1;
const names = (library: LibraryModel[], memory = 16, speed = NVME) => suggestionsFor(drawOrder(asWritten), library, memory * GB, speed).map((item) => item.name);
const wizard16 = ['LFM3-1.7B-Q4_K_M', 'Qwen3.5-4B-Q4_K_M', 'gemma-4-E4B_q4_0-it', 'Qwen4-35B-A3B-UD-IQ4_NL'].map((name) => model(name));

describe('the models that Discover offers', () => {
	it('are the four of the wizard when none of them is installed', () => {
		expect(names([])).toEqual(['LFM3 1.7B', 'Qwen3.5 4B', 'Gemma 4 E4B', 'Qwen4 35B-A3B']);
		expect(names([])).toHaveLength(PLACES);
	});

	it('put others in the free places, first from the first group and then from the second', () => {
		expect(names(wizard16.slice(0, 1))).toEqual(['Qwen3.5 4B', 'Gemma 4 E4B', 'Qwen4 35B-A3B', 'Gemma 4 26B-A4B']);
		expect(names(wizard16)).toEqual(['Gemma 4 26B-A4B', 'Gemma 4 E2B', 'Qwen3.5 9B', 'Inkling 2 Mini 26B-A4B']);
		const more = [...wizard16, model('gemma-4-26B_q4_0-it'), model('Qwen3.5-9B-Q4_K_M')];
		expect(names(more)).toEqual(['Gemma 4 E2B', 'Inkling 2 Mini 26B-A4B', 'Ling 3.0 Tiny', 'MiniCPM5 2B']);
	});

	it('leave out what this computer cannot run at a usable speed, and never repeat a model', () => {
		for (const memory of [4, 6, 8, 16, 32]) {
			const list = suggestionsFor(drawOrder(), [], memory * GB, NVME);
			expect(new Set(list.map((item) => item.repo)).size).toBe(list.length);
			expect(list.length).toBeGreaterThan(0);
		}
		// A slow drive reads too little for a model that is larger than the memory.
		expect(names(wizard16, 16, 0.1e9)).not.toContain('Inkling 2 Mini 26B-A4B');
	});

	it('come in a random order inside each group, and every model reaches the first place', () => {
		const seen = new Set<string>();
		for (let round = 0; round < 200; round++) {
			const order = drawOrder().map((item) => item.name);
			expect(order).toHaveLength(9);
			expect(order.slice(0, 4).sort()).toEqual(['Gemma 4 26B-A4B', 'Gemma 4 E2B', 'Inkling 2 Mini 26B-A4B', 'Qwen3.5 9B']);
			seen.add(order[0]!);
		}
		expect(seen.size).toBe(4);
		expect(shuffled([1, 2, 3], () => 0)).toEqual([2, 3, 1]);
	});
});

describe('an installed model', () => {
	const e4b = suggestionsFor([], [], 16 * GB, NVME).find((item) => item.name === 'Gemma 4 E4B')!;
	const cpm = drawOrder().find((item) => item.name === 'MiniCPM5 2B')!;

	it('is found by any of its names, from any repository', () => {
		expect(installed(e4b, [model('Gemma 4 E4B')])).toBe(true);
		expect(installed(e4b, [model('gemma-4-E4B-it-Q8_0', 4.6e9)])).toBe(true);
		expect(installed(e4b, [model('work', 0, { auto_name: 'Gemma 4 E4B it' })])).toBe(true);
		expect(installed(cpm, [model('MiniCPM5 2.6B', 2.52e9)])).toBe(true);
	});

	it('is not another size, a draft file, a small test copy or a file that is gone', () => {
		expect(installed(e4b, [model('gemma-4-E2B_q4_0-it')])).toBe(false);
		expect(installed(cpm, [model('MiniCPM5-15B-A2.5B-Q4_K_M', 15e9)])).toBe(false);
		expect(installed(e4b, [model('gemma-4-E4B-draft', 0, { draft_only: true })])).toBe(false);
		expect(installed(e4b, [model('gemma-4-E4B-slice', 0.3e9)])).toBe(false);
		expect(installed(e4b, [model('gemma-4-E4B', 0, { available: false, missing: true })])).toBe(false);
		// The drive is only not connected now.
		expect(installed(e4b, [model('gemma-4-E4B', 0, { available: false, missing: true, folder_missing: true })])).toBe(true);
	});
});
