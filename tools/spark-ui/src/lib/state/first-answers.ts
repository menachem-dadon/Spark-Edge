// The first answers of the manager for the opening of the window. The stores take them from here. Plain code: the tests load it too.
import { api } from '$lib/api/client';
import type { AboutInfo, ApplicationSettings, UiPreferences } from '$lib/api/types';
import type { ConversationList } from '$lib/features/chat/types';
import type { ProjectList } from '$lib/features/projects/types';

export interface OpeningAnswers {
	application: ApplicationSettings;
	ui: UiPreferences;
	conversations: ConversationList;
	trash: ConversationList;
	projects: ProjectList;
	about: AboutInfo;
}

type Asks = { [Key in keyof OpeningAnswers]: () => Promise<OpeningAnswers[Key]> };

const asks: Asks = {
	application: () => api.getApplication(),
	ui: () => api.getUiPreferences(),
	conversations: () => api.listConversations(),
	trash: () => api.listConversations('', true),
	projects: () => api.getProjects(),
	about: () => api.getAbout()
};

// The first answers wait here until their stores take them.
const first = new Map<keyof OpeningAnswers, Promise<unknown>>();

// The answer of the opening, once. Afterwards, and for what the opening did not ask, the manager is asked as usual.
export function firstOr<Key extends keyof OpeningAnswers>(key: Key): Promise<OpeningAnswers[Key]> {
	const known = first.get(key) as Promise<OpeningAnswers[Key]> | undefined;
	first.delete(key);
	return known ? known.catch(() => asks[key]()) : asks[key]();
}

export function askFirst(keys: readonly (keyof OpeningAnswers)[]): Promise<unknown> {
	for (const key of keys) {
		const answer = asks[key]();
		answer.catch(() => undefined);
		first.set(key, answer);
	}
	return Promise.allSettled(first.values());
}
