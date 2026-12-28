// What the first picture of the window shows. All of it is asked at once, before the screens draw, so the window opens in one
// step and not in four. What is late does not hold the window back: it comes in afterwards, as it did before.
import { api } from '$lib/api/client';
import type { AboutInfo, ApplicationSettings, UiPreferences } from '$lib/api/types';
import type { ConversationList } from '$lib/features/chat/types';
import type { ProjectList } from '$lib/features/projects/types';
import { LiveState } from './live.svelte';

// The window waits for its first data no longer than this.
export const OPENING_MS = 250;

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

function until(condition: () => boolean): Promise<void> {
	return new Promise((resolve) => {
		const stop = $effect.root(() => {
			$effect(() => {
				if (!condition()) return;
				resolve();
				queueMicrotask(() => stop());
			});
		});
	});
}

// The live state starts before the window draws, and goes on for as long as the window is open.
export const openingLive = new LiveState();

let begun: Promise<unknown> | undefined;

// Once in the life of a window: the first address leads to another one, and its load comes here again.
export function opening(screens: boolean, wait: Promise<unknown>[] = [], limit = OPENING_MS): Promise<unknown> {
	return (begun ??= begin(screens, wait, limit));
}

function begin(screens: boolean, wait: Promise<unknown>[], limit: number): Promise<unknown> {
	openingLive.start();
	const known = until(() => {
		const { connection, status, library, ui, application, ready, modelsKnown } = openingLive;
		if (connection !== 'open' || !status || !library || !ui || !application) return false;
		// An engine that still starts has nothing to say about its models yet.
		return !status.server_ready || (ready && modelsKnown);
	});
	const answers = askFirst(screens ? ['application', 'ui', 'conversations', 'trash', 'projects', 'about'] : ['application', 'ui']);
	return Promise.race([Promise.allSettled([known, answers, ...wait]), new Promise((resolve) => setTimeout(resolve, limit))]);
}
