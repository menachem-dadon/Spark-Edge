import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import type { ApplicationSettings, UiPreferences } from '$lib/api/types';
import { hasMessages, isLocale, loadMessages, type Locale } from '$lib/i18n';
import { themes, type Theme } from '$lib/design-system/tokens';
import { firstOr } from './first-answers';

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
	inspectorOpen?: unknown;
	listWidth?: unknown;
	inspectorWidth?: unknown;
	sideShare?: unknown;
	pinnedOrder?: unknown;
	favoritesOnly?: unknown;
}

// The size of a side panel of the chat, once the user dragged its edge: two widths in pixels, and the part of the room that an
// artifact or a file takes, from 0 to 1.
export type PanelSize = 'listWidth' | 'inspectorWidth' | 'sideShare';
const panelSizes: readonly PanelSize[] = ['listWidth', 'inspectorWidth', 'sideShare'];
const sizeOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
const same = (one: readonly string[], other: readonly string[]) => one.length === other.length && one.every((item, index) => item === other[index]);

type UiKey = 'theme' | 'level' | 'listOpen' | 'inspectorOpen' | 'pinnedOrder' | 'favoritesOnly' | 'savedModels' | PanelSize;

// The manager stores the theme, the level, the side panels of the chat and the order of the pinned conversations (/api/ui-preferences), and the language (/api/application).
// This browser keeps a copy only to paint the first frame right, before the manager answers.
export class Preferences {
	theme = $state<ThemeChoice>('system');
	level = $state<Level>('basic');
	locale = $state<Locale>('he');
	// The list of conversations beside the chat, as the user left it in a wide window.
	listOpen = $state(true);
	// The settings of the conversation on its other side: closed until the user opens them once.
	inspectorOpen = $state(false);
	// Null: the size that the program gives.
	listWidth = $state<number | null>(null);
	inspectorWidth = $state<number | null>(null);
	sideShare = $state<number | null>(null);
	// The ids of the pinned conversations as the user put them. A conversation that is not here was pinned later.
	pinnedOrder = $state.raw<readonly string[]>([]);
	// The model menu of the chat shows only the models with a star.
	favoritesOnly = $state(false);
	// The models of Discover that the user saved for later, as the manager keeps them. Discover reads what is in them.
	savedModels = $state.raw<readonly unknown[]>([]);
	systemDark = $state(false);
	readonly resolvedTheme: Theme = $derived(this.theme === 'system' ? (this.systemDark ? 'dark' : 'light') : this.theme);
	#appRevision: number | null = null;
	#uiConnected = false;
	#uiRevision = 0;
	// Values this window is saving. A live event with an older value must not undo them.
	readonly #saving = new Map<UiKey, unknown>();
	// The revision that saved each value, until the live events reach it. An older event can still arrive after the answer to the save.
	readonly #saved = new Map<UiKey, number>();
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
		if (typeof stored.inspectorOpen === 'boolean') this.inspectorOpen = stored.inspectorOpen;
		for (const key of panelSizes) this[key] = sizeOf(stored[key]);
		this.pinnedOrder = idsOf(stored.pinnedOrder);
		this.favoritesOnly = stored.favoritesOnly === true;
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
			const { theme, level, locale, listOpen, inspectorOpen, listWidth, inspectorWidth, sideShare, pinnedOrder, favoritesOnly } = this;
			this.#storage?.setItem(STORAGE_KEY, JSON.stringify({ theme, level, locale, listOpen, inspectorOpen, listWidth, inspectorWidth, sideShare, pinnedOrder, favoritesOnly }));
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
			if (this.#uiRevision === saved.revision) this.#saved.set(key, saved.revision);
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

	setInspectorOpen(value: boolean): Promise<boolean> {
		this.inspectorOpen = value;
		return this.#saveUi('inspectorOpen', value);
	}

	setPanelSize(key: PanelSize, value: number | null): Promise<boolean> {
		this[key] = value;
		return this.#saveUi(key, value);
	}

	setFavoritesOnly(value: boolean): Promise<boolean> {
		this.favoritesOnly = value;
		return this.#saveUi('favoritesOnly', value);
	}

	setSavedModels(models: readonly unknown[]): Promise<boolean> {
		this.savedModels = models;
		return this.#saveUi('savedModels', models);
	}

	setPinnedOrder(ids: readonly string[]): Promise<boolean> {
		this.pinnedOrder = ids;
		return this.#saveUi('pinnedOrder', ids);
	}

	// A conversation that is not pinned any more has no place in the order. When it is pinned again it comes first.
	forgetPinned(id: string): void {
		if (this.pinnedOrder.includes(id)) void this.setPinnedOrder(this.pinnedOrder.filter((item) => item !== id));
	}

	// Reads the stored choices from the manager. Without a manager (a development server) the browser copy stays.
	async connect(): Promise<void> {
		const [application, ui] = await Promise.allSettled([firstOr('application'), firstOr('ui')]);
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

	#mine(key: UiKey): boolean {
		return this.#saving.has(key) || this.#saved.has(key);
	}

	// Applies the UI preferences of a live event, also one that another window caused.
	applyUi(ui: UiPreferences): void {
		this.#uiConnected = true;
		this.#uiRevision = ui.revision;
		for (const [key, revision] of this.#saved) if (ui.revision >= revision) this.#saved.delete(key);
		const { theme, level, listOpen, inspectorOpen } = ui.values;
		let changed = false;
		if (isThemeChoice(theme) && !this.#mine('theme') && theme !== this.theme) {
			this.theme = theme;
			changed = true;
		}
		if (isLevel(level) && !this.#mine('level') && level !== this.level) {
			this.level = level;
			changed = true;
		}
		if (typeof listOpen === 'boolean' && !this.#mine('listOpen') && listOpen !== this.listOpen) {
			this.listOpen = listOpen;
			changed = true;
		}
		if (typeof inspectorOpen === 'boolean' && !this.#mine('inspectorOpen') && inspectorOpen !== this.inspectorOpen) {
			this.inspectorOpen = inspectorOpen;
			changed = true;
		}
		const favoritesOnly = ui.values.favoritesOnly === true;
		if (!this.#mine('favoritesOnly') && favoritesOnly !== this.favoritesOnly) {
			this.favoritesOnly = favoritesOnly;
			changed = true;
		}
		if (!this.#mine('savedModels')) this.savedModels = Array.isArray(ui.values.savedModels) ? ui.values.savedModels : [];
		for (const key of panelSizes) {
			const size = sizeOf(ui.values[key]);
			if (this.#mine(key) || size === this[key]) continue;
			this[key] = size;
			changed = true;
		}
		const order = idsOf(ui.values.pinnedOrder);
		if (!this.#mine('pinnedOrder') && !same(order, this.pinnedOrder)) {
			this.pinnedOrder = order;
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
