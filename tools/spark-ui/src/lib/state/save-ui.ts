import { api, ApiError } from '$lib/api/client';
import type { LiveState } from './live.svelte';

const turns = new WeakMap<LiveState, Promise<unknown>>();

// Saves a change that is made from the stored UI preferences. One save after the other, each over the newest values, so two
// quick changes do not undo each other.
export function saveUi(live: LiveState, change: (values: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
	const run = async () => {
		let stored = live.ui ?? (await api.getUiPreferences());
		for (let attempt = 0; ; attempt++) {
			try {
				live.apply('ui', await api.setUiPreferences(change(stored.values), stored.revision));
				return;
			} catch (reason) {
				// 409: the values here were not the newest.
				if (!(reason instanceof ApiError) || reason.status !== 409 || attempt === 4) throw reason;
				stored = await api.getUiPreferences();
				live.apply('ui', stored);
			}
		}
	};
	const done = (turns.get(live) ?? Promise.resolve()).then(run);
	turns.set(live, done.catch(() => undefined));
	return done;
}
