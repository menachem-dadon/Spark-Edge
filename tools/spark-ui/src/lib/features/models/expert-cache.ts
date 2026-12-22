// The size of the expert cache on the model page: shown in gigabytes, saved in MiB.
import type { ModelProfile, ModelRecommendation } from '$lib/api/types';

export const toMib = (gigabytes: number) => Math.round(gigabytes * 1024);
export const toGigabytes = (mib: number) => Math.round((mib / 1024) * 100) / 100;

// The same rule as the manager: a profile saved before the cache had a mode of its own follows the memory split.
export function cacheFixed(profile: Pick<ModelProfile, 'cache' | 'cache_mode' | 'memory_mode'>): boolean {
	return profile.cache > 0 && (profile.cache_mode === 'fixed' || (profile.cache_mode === '' && profile.memory_mode === 'manual'));
}

// The scale of the slider, in whole tenths of a gigabyte. It depends on the computer and the model, not on the free memory.
export function cacheScale(plan: Pick<ModelRecommendation, 'cache_min_mib' | 'cache_max_mib'>): { min: number; max: number } {
	const min = Math.max(0.1, Math.ceil((plan.cache_min_mib / 1024) * 10) / 10);
	return { min, max: Math.max(min, Math.floor((plan.cache_max_mib / 1024) * 10) / 10) };
}

// The size that a fixed cache starts with: what the automatic plan gives now.
export function cacheStart(plan: Pick<ModelRecommendation, 'cache_min_mib' | 'cache_max_mib' | 'cache_recommended_mib'>): number {
	const { min, max } = cacheScale(plan);
	return toMib(Math.min(max, Math.max(min, Math.round((plan.cache_recommended_mib / 1024) * 10) / 10)));
}
