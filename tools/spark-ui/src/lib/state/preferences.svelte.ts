import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import { isLocale, type Locale } from '$lib/i18n';
import { themes, type Theme } from '$lib/design-system/tokens';

export type ThemeChoice = Theme | 'system';
export type Level = 'basic' | 'advanced' | 'developer';

export const levels: readonly Level[] = ['basic', 'advanced', 'developer'];
export const themeChoices: readonly ThemeChoice[] = ['light', 'dark', 'system'];

export function isLevel(value: unknown): value is Level {
	return levels.includes(value as Level);
}

export function levelAtLeast(current: Level, min: Level): boolean {
	return levels.indexOf(current) >= levels.indexOf(min);
}

function isThemeChoice(value: unknown): value is ThemeChoice {
	return value === 'system' || themes.includes(value as Theme);
}

export const STORAGE_KEY = 'spark-ui.preferences';

interface Stored {
	theme?: unknown;
	level?: unknown;
	locale?: unknown;
}

// Theme and level stay in this browser until the manager stores UI preferences (wave UI-2).
// The language is already a manager setting (/api/application), so it is read and written there.
export class Preferences {
	theme = $state<ThemeChoice>('system');
	level = $state<Level>('basic');
	locale = $state<Locale>('he');
	systemDark = $state(false);
	readonly resolvedTheme: Theme = $derived(this.theme === 'system' ? (this.systemDark ? 'dark' : 'light') : this.theme);
	#revision: number | null = null;
	readonly #storage: Storage | undefined;

	constructor(storage?: Storage) {
		this.#storage = storage;
		let stored: Stored = {};
		try {
			stored = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}') as Stored;
		} catch {
			stored = {};
		}
		if (isThemeChoice(stored.theme)) this.theme = stored.theme;
		if (isLevel(stored.level)) this.level = stored.level;
		if (isLocale(stored.locale)) this.locale = stored.locale;
	}

	get connected(): boolean {
		return this.#revision !== null;
	}

	#save(): void {
		try {
			this.#storage?.setItem(STORAGE_KEY, JSON.stringify({ theme: this.theme, level: this.level, locale: this.locale }));
		} catch {
			// Storage can be full or blocked. The choice still applies until the window closes.
		}
	}

	setTheme(value: ThemeChoice): void {
		this.theme = value;
		this.#save();
	}

	setLevel(value: Level): void {
		this.level = value;
		this.#save();
	}

	// Reads the language from the manager. Without a manager (a development server) the stored choice stays.
	async connect(): Promise<void> {
		try {
			const application = await api.getApplication();
			this.#revision = application.revision;
			if (isLocale(application.locale)) {
				this.locale = application.locale;
				this.#save();
			}
		} catch {
			this.#revision = null;
		}
	}

	// Returns false when the manager did not save the language. The choice then applies to this window only.
	async setLocale(value: Locale): Promise<boolean> {
		this.locale = value;
		this.#save();
		if (this.#revision === null) return true;
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const application = await api.setApplication({ locale: value, revision: this.#revision });
				this.#revision = application.revision;
				return true;
			} catch (error) {
				// 409: another window changed the settings first. Read the new revision and try once more.
				if (!(error instanceof ApiError) || error.status !== 409 || attempt > 0) return false;
				try {
					this.#revision = (await api.getApplication()).revision;
				} catch {
					return false;
				}
			}
		}
		return false;
	}

	watchSystemTheme(query: MediaQueryList): () => void {
		this.systemDark = query.matches;
		const update = (event: MediaQueryListEvent) => (this.systemDark = event.matches);
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	}
}

const KEY = Symbol('preferences');

export function providePreferences(preferences: Preferences): Preferences {
	setContext(KEY, preferences);
	return preferences;
}

export function usePreferences(): Preferences {
	const preferences = getContext<Preferences | undefined>(KEY);
	if (!preferences) throw new Error('usePreferences needs the root layout above it.');
	return preferences;
}
