import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type ApplicationSettings } from '$lib/api/client';
import type { UiPreferences } from '$lib/api/types';
import { levelAtLeast, Preferences, STORAGE_KEY } from '$lib/state/preferences.svelte';

const settings = (revision: number, locale: 'he' | 'en' = 'he'): ApplicationSettings => ({ revision, locale });
const ui = (revision: number, values: Record<string, unknown> = {}): UiPreferences => ({ revision, values });

afterEach(() => vi.restoreAllMocks());

describe('preferences', () => {
	it('starts with Hebrew, the basic level and the Windows theme', () => {
		const prefs = new Preferences(localStorage);
		expect(prefs.locale).toBe('he');
		expect(prefs.level).toBe('basic');
		expect(prefs.theme).toBe('system');
	});

	it('keeps theme and level in the browser storage', () => {
		new Preferences(localStorage).setTheme('dark');
		const first = new Preferences(localStorage);
		first.setLevel('developer');
		const second = new Preferences(localStorage);
		expect(second.theme).toBe('dark');
		expect(second.level).toBe('developer');
	});

	it('remembers that the list of conversations is closed, here and in the manager', async () => {
		const set = vi.spyOn(api, 'setUiPreferences').mockResolvedValue(ui(2, { listOpen: false }));
		const first = new Preferences(localStorage);
		expect(first.listOpen).toBe(true);
		first.applyUi(ui(1));
		await first.setListOpen(false);
		expect(set).toHaveBeenCalledWith({ listOpen: false });
		expect(new Preferences(localStorage).listOpen).toBe(false);
	});

	it('keeps the settings of the conversation closed until they are opened once, and then remembers them (wave UI-14)', async () => {
		const set = vi.spyOn(api, 'setUiPreferences').mockImplementation(async (values) => ui(2, values));
		const first = new Preferences(localStorage);
		expect(first.inspectorOpen).toBe(false);
		first.applyUi(ui(1));
		expect(first.inspectorOpen).toBe(false);
		await first.setInspectorOpen(true);
		expect(set).toHaveBeenCalledWith({ inspectorOpen: true });
		expect(new Preferences(localStorage).inspectorOpen).toBe(true);
		first.applyUi(ui(3, { inspectorOpen: false }));
		expect(new Preferences(localStorage).inspectorOpen).toBe(false);
	});

	it('ignores stored values it does not know', () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'blue', level: 'expert', locale: 'fr' }));
		const prefs = new Preferences(localStorage);
		expect([prefs.theme, prefs.level, prefs.locale]).toEqual(['system', 'basic', 'he']);
		localStorage.setItem(STORAGE_KEY, '{not json');
		expect(new Preferences(localStorage).level).toBe('basic');
	});

	it('follows Windows when the theme is "system"', () => {
		const prefs = new Preferences(localStorage);
		prefs.systemDark = true;
		expect(prefs.resolvedTheme).toBe('dark');
		prefs.setTheme('light');
		expect(prefs.resolvedTheme).toBe('light');
	});

	it('reads the language from the manager', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(4, 'en'));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(prefs.connected).toBe(true);
		expect(prefs.locale).toBe('en');
	});

	it('works without a manager and keeps the language in this window', async () => {
		vi.spyOn(api, 'getApplication').mockRejectedValue(new TypeError('Failed to fetch'));
		const set = vi.spyOn(api, 'setApplication');
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(prefs.connected).toBe(false);
		expect(await prefs.setLocale('en')).toBe(true);
		expect(set).not.toHaveBeenCalled();
		expect(new Preferences(localStorage).locale).toBe('en');
	});

	it('saves the language with the current revision', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(7));
		const set = vi.spyOn(api, 'setApplication').mockResolvedValue(settings(8, 'en'));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setLocale('en')).toBe(true);
		expect(set).toHaveBeenCalledWith({ locale: 'en', revision: 7 });
	});

	it('reads the revision again and retries once when another window saved first (409)', async () => {
		const get = vi.spyOn(api, 'getApplication').mockResolvedValueOnce(settings(1)).mockResolvedValueOnce(settings(2));
		const set = vi.spyOn(api, 'setApplication').mockRejectedValueOnce(new ApiError(409, 'revision mismatch')).mockResolvedValueOnce(settings(3, 'en'));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setLocale('en')).toBe(true);
		expect(get).toHaveBeenCalledTimes(2);
		expect(set).toHaveBeenLastCalledWith({ locale: 'en', revision: 2 });
	});

	it('reports a language the manager did not save', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'setApplication').mockRejectedValue(new ApiError(500, 'disk full'));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setLocale('en')).toBe(false);
		expect(prefs.locale).toBe('en');
	});

	it('reads the theme and the level from the manager', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(5, { theme: 'dark', level: 'advanced' }));
		const set = vi.spyOn(api, 'setUiPreferences');
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect([prefs.theme, prefs.level]).toEqual(['dark', 'advanced']);
		expect(set).not.toHaveBeenCalled();
		// The browser copy paints the next start in the same theme.
		expect(new Preferences(localStorage).theme).toBe('dark');
	});

	it('saves the theme and the level in the manager', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1));
		const set = vi.spyOn(api, 'setUiPreferences').mockImplementation(async (values) => ui(2, values));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setTheme('light')).toBe(true);
		expect(set).toHaveBeenLastCalledWith({ theme: 'light' });
		expect(await prefs.setLevel('developer')).toBe(true);
		expect(set).toHaveBeenLastCalledWith({ level: 'developer' });
	});

	it('moves the choices of this browser to the manager on the first start after the update', async () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark', level: 'advanced' }));
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1, { other: 1 }));
		const set = vi.spyOn(api, 'setUiPreferences').mockResolvedValue(ui(2, { other: 1, theme: 'dark', level: 'advanced' }));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(set).toHaveBeenCalledWith({ theme: 'dark', level: 'advanced' });
		expect([prefs.theme, prefs.level]).toEqual(['dark', 'advanced']);
	});

	it('does not move default choices, and the manager wins when it has its own', async () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme: 'dark', level: 'basic' }));
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(3, { theme: 'light' }));
		const set = vi.spyOn(api, 'setUiPreferences');
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(set).not.toHaveBeenCalled();
		expect(prefs.theme).toBe('light');
	});

	it('follows another window, without undoing a choice it is still saving', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1));
		let finish: (value: UiPreferences) => void = () => {};
		vi.spyOn(api, 'setUiPreferences').mockImplementation(() => new Promise((resolve) => (finish = resolve)));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		const saving = prefs.setTheme('dark');
		// An event from before the save arrives while it is on its way.
		prefs.applyUi(ui(1, { theme: 'light', level: 'advanced' }));
		expect([prefs.theme, prefs.level]).toEqual(['dark', 'advanced']);
		finish(ui(2, { theme: 'dark', level: 'advanced' }));
		expect(await saving).toBe(true);
		prefs.applyUi(ui(3, { theme: 'system' }));
		expect(prefs.theme).toBe('system');
		// Unknown values from the manager are ignored.
		prefs.applyUi(ui(4, { theme: 'blue', level: 'expert' }));
		expect([prefs.theme, prefs.level]).toEqual(['system', 'advanced']);
	});

	it('does not let the answer to an older save undo a newer change of another window', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1));
		let finish: (value: UiPreferences) => void = () => {};
		vi.spyOn(api, 'setUiPreferences').mockImplementation(() => new Promise((resolve) => (finish = resolve)));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		const saving = prefs.setTheme('dark');
		prefs.applyUi(ui(3, { theme: 'dark', level: 'developer' }));
		finish(ui(2, { theme: 'dark', level: 'basic' }));
		expect(await saving).toBe(true);
		expect(prefs.level).toBe('developer');
	});

	it('does not let an event from before a save undo it, when the answer to the save came first', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1));
		vi.spyOn(api, 'setUiPreferences').mockImplementation(async (values) => ui(3, values));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setListOpen(false)).toBe(true);
		// Late, on its slower connection: the list stays closed, and the rest of the event applies.
		prefs.applyUi(ui(2, { listOpen: true, inspectorOpen: true }));
		expect([prefs.listOpen, prefs.inspectorOpen]).toEqual([false, true]);
		prefs.applyUi(ui(3, { listOpen: false }));
		// The stream passed the save. From here it is always right, also when the manager counts from the start again.
		prefs.applyUi(ui(1, { listOpen: true }));
		expect(prefs.listOpen).toBe(true);
	});

	it('reports a theme the manager did not save, and keeps it in this window', async () => {
		vi.spyOn(api, 'getApplication').mockResolvedValue(settings(1));
		vi.spyOn(api, 'getUiPreferences').mockResolvedValue(ui(1));
		vi.spyOn(api, 'setUiPreferences').mockRejectedValue(new ApiError(500, 'disk full'));
		const prefs = new Preferences(localStorage);
		await prefs.connect();
		expect(await prefs.setTheme('dark')).toBe(false);
		expect(prefs.theme).toBe('dark');
		// A later event may bring the stored value back, since the save failed.
		prefs.applyUi(ui(1, { theme: 'light' }));
		expect(prefs.theme).toBe('light');
	});

	it('follows the language that another window chose', () => {
		const prefs = new Preferences(localStorage);
		prefs.applyApplication(settings(9, 'en'));
		expect(prefs.locale).toBe('en');
		expect(prefs.connected).toBe(true);
	});

	it('orders the levels basic, advanced, developer', () => {
		expect(levelAtLeast('developer', 'advanced')).toBe(true);
		expect(levelAtLeast('advanced', 'advanced')).toBe(true);
		expect(levelAtLeast('basic', 'advanced')).toBe(false);
	});
});
