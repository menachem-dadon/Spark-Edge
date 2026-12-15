// Saving of Settings that the manager keeps: the application settings need the revision they read, and the
// appearance and the onboarding flag are UI preferences.
import { api, ApiError, type ApplicationPatch, type ApplicationSettings } from '$lib/api/client';
import { readAppearance, storedAppearance, type Appearance, type ModelNameOptions } from '$lib/state/appearance';
import type { LiveState } from '$lib/state/live.svelte';

// Another window may have saved first (409). Then the change is tried once more on top of the new revision.
export async function saveApplication(live: LiveState, patch: Omit<ApplicationPatch, 'revision'>): Promise<ApplicationSettings> {
	for (let attempt = 0; ; attempt++) {
		const revision = live.application?.revision ?? (await api.getApplication()).revision;
		try {
			const saved = await api.setApplication({ ...patch, revision });
			live.apply('application', saved);
			return saved;
		} catch (reason) {
			if (!(reason instanceof ApiError) || reason.status !== 409 || attempt > 0) throw reason;
			live.apply('application', await api.getApplication());
		}
	}
}

export async function saveAppearance(live: LiveState, patch: Partial<Omit<Appearance, 'names'>> & { names?: Partial<ModelNameOptions> }): Promise<void> {
	const current = readAppearance(live.ui?.values.appearance);
	const next = storedAppearance(current, patch);
	live.apply('ui', await api.setUiPreferences({ appearance: Object.keys(next).length ? next : null }));
}
