// Settings that are saved together under one key: two quick changes stay, also when an older event of the manager comes between.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '$lib/api/client';
import type { UiPreferences } from '$lib/api/types';
import { saveAppearance } from '$lib/features/settings/save';
import { LiveState } from '$lib/state/live.svelte';

let kept: UiPreferences;
let live: LiveState;

beforeEach(() => {
	kept = { revision: 4, values: { appearance: { readingWidth: 920, textScale: 115 } } };
	live = new LiveState();
	live.apply('ui', structuredClone(kept));
	vi.spyOn(api, 'getUiPreferences').mockImplementation(async () => structuredClone(kept));
	vi.spyOn(api, 'setUiPreferences').mockImplementation(async (values, revision) => {
		await new Promise((resolve) => setTimeout(resolve, 5));
		if (revision !== undefined && revision !== kept.revision) throw new ApiError(409, 'changed', '');
		kept = { revision: kept.revision + 1, values: Object.fromEntries(Object.entries({ ...kept.values, ...values }).filter(([, value]) => value !== null)) };
		return structuredClone(kept);
	});
});
afterEach(() => void vi.restoreAllMocks());

it('keeps both of two quick changes', async () => {
	await Promise.all([saveAppearance(live, { readingWidth: 760 }), saveAppearance(live, { textScale: 100 })]);
	expect(kept.values).toEqual({});
});

it('keeps the first change when an older event comes after its answer', async () => {
	const older = structuredClone(kept);
	await saveAppearance(live, { readingWidth: 760 });
	live.apply('ui', older, true);
	await saveAppearance(live, { textScale: 100 });
	expect(kept.values).toEqual({});
});

it('goes on after a save that failed', async () => {
	vi.mocked(api.setUiPreferences).mockRejectedValueOnce(new ApiError(500, 'disk', ''));
	const first = saveAppearance(live, { readingWidth: 640 });
	const second = saveAppearance(live, { textScale: 100 });
	await expect(first).rejects.toThrow();
	await second;
	expect(kept.values).toEqual({ appearance: { readingWidth: 920 } });
});
