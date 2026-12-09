import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type ApplicationSettings } from '$lib/api/client';
import { levelAtLeast, Preferences, STORAGE_KEY } from '$lib/state/preferences.svelte';

const settings = (revision: number, locale: 'he' | 'en' = 'he'): ApplicationSettings => ({ revision, locale });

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

	it('orders the levels basic, advanced, developer', () => {
		expect(levelAtLeast('developer', 'advanced')).toBe(true);
		expect(levelAtLeast('advanced', 'advanced')).toBe(true);
		expect(levelAtLeast('basic', 'advanced')).toBe(false);
	});
});
