import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import type { ApplicationSettings, UiPreferences } from '$lib/api/types';
import { hasMessages, isLocale, loadMessages, type Locale } from '$lib/i18n';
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

export function isThemeChoice(value: unknown): value is ThemeChoice {
	return value === 'system' || themes.includes(value as Theme);
}

export const STORAGE_KEY = 'spark-ui.preferences';

// The language this browser used last, for the first frame.
export function storedLocale(storage?: Storage): Locale {
	try {
		const { locale } = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '{}') as Stored;
		return isLocale(locale) ? locale : 'he';
	} catch {
		return 'he';
	}
}

interface Stored {
	theme?: unknown;
	level?: unknown;
	locale?: unknown;
	listOpen?: unknown;
}

type UiKey = 'theme' | 'level' | 'listOpen';

// The manager stores the theme, the level and whether the list of conversations is open (/api/ui-preferences) and the language (/api/application).
// This browser keeps a copy only to paint the first frame right, before the manager answers.
export class Preferences {
	theme = $state<ThemeChoice>('system');
	level = $state<Level>('basic');
	locale = $state<Locale>('he');
	// The list of conversations beside the chat, as the user left it in a wide window.
	listOpen = $state(true);
	systemDark = $state(false);
	readonly resolvedTheme: Theme = $derived(this.theme === 'system' ? (this.systemDark ? 'dark' : 'light') : this.theme);
	#appRevision: number | null = null;
	#uiConnected = false;
	#uiRevision = 0;
	// Values this window is saving. A live event with an older value must not undo them.
	readonly #saving = new Map<UiKey, unknown>();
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
		if (typeof stored.listOpen === 'boolean') this.listOpen = stored.listOpen;
	}

	get connected(): boolean {
		return this.#appRevision !== null;
	}

	#wantedLocale: Locale | null = null;

	// The window changes its language when the texts of the new one are here. The last choice wins.
	async #useLocale(value: Locale): Promise<void> {
		this.#wantedLocale = value;
		if (!hasMessages(value)) await loadMessages(value).catch(() => undefined);
		if (this.#wantedLocale !== value) return;
		this.locale = value;
		this.#cache();
	}

	#cache(): void {
		try {
			this.#storage?.setItem(STORAGE_KEY, JSON.stringify({ theme: this.theme, level: this.level, locale: this.locale, listOpen: this.listOpen }));
		} catch {
			// Storage can be full or blocked. The choice still applies until the window closes.
		}
	}

	// Returns false when the manager did not save the value. The choice then applies to this window only.
	async #saveUi(key: UiKey, value: unknown): Promise<boolean> {
		this.#cache();
		if (!this.#uiConnected) return true;
		this.#saving.set(key, value);
		try {
			const saved = await api.setUiPreferences({ [key]: value });
			if (this.#saving.get(key) === value) this.#saving.delete(key);
			this.#applyAnswer(saved);
			return true;
		} catch {
			if (this.#saving.get(key) === value) this.#saving.delete(key);
			return false;
		}
	}

	setTheme(value: ThemeChoice): Promise<boolean> {
		this.theme = value;
		return this.#saveUi('theme', value);
	}

	setLevel(value: Level): Promise<boolean> {
		this.level = value;
		return this.#saveUi('level', value);
	}

	setListOpen(value: boolean): Promise<boolean> {
		this.listOpen = value;
		return this.#saveUi('listOpen', value);
	}

	// Reads the stored choices from the manager. Without a manager (a development server) the browser copy stays.
	async connect(): Promise<void> {
		const [application, ui] = await Promise.allSettled([api.getApplication(), api.getUiPreferences()]);
		if (application.status === 'fulfilled') this.applyApplication(application.value);
		else this.#appRevision = null;
		if (ui.status === 'fulfilled') {
			this.#uiConnected = true;
			const values = ui.value.values;
			// The first run after the update: this browser had the theme and level, the manager does not yet.
			const missing: Partial<Record<UiKey, unknown>> = {};
			if (!isThemeChoice(values.theme) && this.theme !== 'system') missing.theme = this.theme;
			if (!isLevel(values.level) && this.level !== 'basic') missing.level = this.level;
			this.#applyAnswer(ui.value);
			if (Object.keys(missing).length) {
				try {
					this.#applyAnswer(await api.setUiPreferences(missing));
				} catch {
					// The browser copy still applies. The next start tries again.
				}
			}
		}
	}

	// Applies the application settings from the manager, from an answer or a live event.
	applyApplication(application: ApplicationSettings): void {
		this.#appRevision = application.revision;
		if (isLocale(application.locale) && application.locale !== (this.#wantedLocale ?? this.locale)) void this.#useLocale(application.locale);
	}

	// An answer can arrive after the live event of a newer change in another window, and must not undo it.
	#applyAnswer(ui: UiPreferences): void {
		if (ui.revision >= this.#uiRevision) this.applyUi(ui);
	}

	// Applies the UI preferences of a live event, also one that another window caused.
	applyUi(ui: UiPreferences): void {
		this.#uiConnected = true;
		this.#uiRevision = ui.revision;
		const { theme, level, listOpen } = ui.values;
		let changed = false;
		if (isThemeChoice(theme) && !this.#saving.has('theme') && theme !== this.theme) {
			this.theme = theme;
			changed = true;
		}
		if (isLevel(level) && !this.#saving.has('level') && level !== this.level) {
			this.level = level;
			changed = true;
		}
		if (typeof listOpen === 'boolean' && !this.#saving.has('listOpen') && listOpen !== this.listOpen) {
			this.listOpen = listOpen;
			changed = true;
		}
		if (changed) this.#cache();
	}

	// Returns false when the manager did not save the language. The choice then applies to this window only.
	async setLocale(value: Locale): Promise<boolean> {
		await this.#useLocale(value);
		if (this.#appRevision === null) return true;
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const application = await api.setApplication({ locale: value, revision: this.#appRevision });
				this.#appRevision = application.revision;
				return true;
			} catch (error) {
				// 409: another window changed the settings first. Read the new revision and try once more.
				if (!(error instanceof ApiError) || error.status !== 409 || attempt > 0) return false;
				try {
					this.#appRevision = (await api.getApplication()).revision;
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
