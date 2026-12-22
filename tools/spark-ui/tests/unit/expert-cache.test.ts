// The size of the expert cache: the scale, the conversion and which profiles have a fixed size.
import { describe, expect, it } from 'vitest';
import { cacheFixed, cacheScale, cacheStart, toGigabytes, toMib } from '$lib/features/models/expert-cache';

const plan = { cache_min_mib: 602, cache_max_mib: 11830, cache_recommended_mib: 4198 };

describe('expert cache size', () => {
	it('keeps a size through the conversion to gigabytes and back', () => {
		expect(toMib(5)).toBe(5120);
		expect(toGigabytes(5120)).toBe(5);
		expect(toGigabytes(4198)).toBe(4.1);
		for (let tenths = 1; tenths <= 640; tenths++) expect(toGigabytes(toMib(tenths / 10))).toBe(tenths / 10);
		expect(toGigabytes(toMib(5.25))).toBe(5.25);
	});

	it('has a scale inside the limits of the manager', () => {
		expect(cacheScale(plan)).toEqual({ min: 0.6, max: 11.5 });
		expect(toMib(cacheScale(plan).min)).toBeGreaterThanOrEqual(plan.cache_min_mib);
		expect(toMib(cacheScale(plan).max)).toBeLessThanOrEqual(plan.cache_max_mib);
		// a small model: one size, not a scale that runs backwards
		expect(cacheScale({ cache_min_mib: 64, cache_max_mib: 64 })).toEqual({ min: 0.1, max: 0.1 });
	});

	it('starts a fixed size from the planned one, inside the scale', () => {
		expect(cacheStart(plan)).toBe(toMib(4.1));
		expect(cacheStart({ ...plan, cache_recommended_mib: 602 })).toBe(toMib(0.6));
		expect(cacheStart({ ...plan, cache_recommended_mib: 11830 })).toBe(toMib(11.5));
	});

	it('knows a fixed size, also in a profile from before the cache had a mode', () => {
		expect(cacheFixed({ cache: 5120, cache_mode: 'fixed', memory_mode: 'auto' })).toBe(true);
		expect(cacheFixed({ cache: 5120, cache_mode: 'auto', memory_mode: 'manual' })).toBe(false);
		expect(cacheFixed({ cache: 5120, cache_mode: '', memory_mode: 'manual' })).toBe(true);
		expect(cacheFixed({ cache: 5120, cache_mode: '', memory_mode: 'auto' })).toBe(false);
	});
});
