import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Messages } from '$lib/i18n';
import { en } from '$lib/i18n/messages/en';
import { he } from '$lib/i18n/messages/he';
import { settingCommand } from '$lib/features/shell/commands';
import { panelOf, settingPanels } from '$lib/features/settings/panels';
import { findSettings, settingEntries } from '$lib/features/settings/setting-index';

describe('settings topics', () => {
	it('lists the nine topics of the prototype, in its order', () => {
		expect(settingPanels.map((item) => item.id)).toEqual(['general', 'appearance', 'chat', 'voice', 'storage', 'engine', 'privacy', 'keys', 'about']);
	});

	// The screen opens on General the first time, and after that where the user left it. A link to a topic opens it.
	it('opens the topic of the address, and the last one without an address', () => {
		expect(panelOf(undefined)).toBe('general');
		expect(panelOf('storage')).toBe('storage');
		expect(panelOf('about')).toBe('about');
		expect(panelOf('appearance')).toBe('appearance');
		expect(panelOf(undefined)).toBe('appearance');
		expect(panelOf('nothing')).toBe('general');
		expect(panelOf('general')).toBe('general');
		expect(panelOf(undefined)).toBe('general');
	});

	it('every name and search word has a text in both languages', () => {
		for (const item of settingPanels) {
			for (const key of [item.label, ...item.keywords]) {
				expect((he as Partial<Messages>)[key], key).toBeTruthy();
				expect(en[key], key).toBeTruthy();
			}
		}
	});
});

// The settings as the panels write them: each row with its group and the lowest level that shows it.
const PANELS = { general: 'settings/GeneralPanel', appearance: 'chat/AppearancePanel', chat: 'chat/ChatSettingsPanel', voice: 'settings/VoicePanel', storage: 'settings/StoragePanel', engine: 'settings/EnginePanel', privacy: 'settings/PrivacyPanel' };
const LEVELS = ['basic', 'advanced', 'developer'];

function rowsOf(panel: keyof typeof PANELS): { rows: string[]; dynamic: number } {
	const source = readFileSync(`src/lib/features/${PANELS[panel]}.svelte`, 'utf8');
	const rows: string[] = [];
	let dynamic = 0;
	let group = { title: '', min: 'basic' };
	for (const [, kind, attributes = ''] of source.matchAll(/<(SettingGroup|SettingRow)\b((?:[^>{"]|"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>/g)) {
		const title = /title=\{i18n\.t\('([\w.]+)'\)\}/.exec(attributes)?.[1];
		const min = /\bmin="(\w+)"/.exec(attributes)?.[1] ?? 'basic';
		if (kind === 'SettingGroup') group = { title: title ?? '', min };
		else if (!title) dynamic += 1;
		else rows.push([panel, group.title, title, LEVELS[Math.max(LEVELS.indexOf(min), LEVELS.indexOf(group.min))]].join(' '));
	}
	return { rows, dynamic };
}

describe('the search of the settings', () => {
	const names = (query: string) => findSettings(query).map((entry) => entry.title);

	it('knows every setting of every topic, in its group and level', () => {
		for (const panel of Object.keys(PANELS) as (keyof typeof PANELS)[]) {
			const known = settingEntries.filter((entry) => entry.panel === panel && !entry.title.startsWith('chat.reason')).map((entry) => [panel, entry.group, entry.title, entry.min].join(' '));
			expect(known, panel).toEqual(rowsOf(panel).rows);
		}
		// Rows without a fixed name: the four limits of the thinking (in the index by their names), a folder and the engines.
		expect(Object.fromEntries((Object.keys(PANELS) as (keyof typeof PANELS)[]).map((panel) => [panel, rowsOf(panel).dynamic]))).toEqual({ general: 0, appearance: 0, chat: 1, voice: 0, storage: 1, engine: 3, privacy: 0 });
		expect(settingEntries.filter((entry) => entry.title.startsWith('chat.reason'))).toHaveLength(4);
		const keys = readFileSync('src/lib/features/settings/KeysPanel.svelte', 'utf8');
		expect(settingEntries.filter((entry) => entry.panel === 'keys').map((entry) => entry.title)).toEqual([...keys.matchAll(/label: '(keys\.\w+)'/g)].map((match) => match[1]));
	});

	it('finds by the name, by the description and by the name in the other language, with the names first', () => {
		expect(names('עצירה')[0]).toBe('chat.stopStrings');
		expect(names('max tokens')[0]).toBe('chat.maxTokens');
		// The sampling values are in the profiles, and not in the settings.
		expect(names('טמפרטורה')).toEqual([]);
		expect(names('דחיסה')).toEqual(expect.arrayContaining(['cs.compact', 'cs.compactAt']));
		expect(names('דחיסה אוטומטית')[0]).toBe('cs.compact');
		expect(names('gated')).toEqual(['storage.account']);
		expect(names('hugging face')[0]).toMatch(/^storage\./);
		expect(names('')).toEqual([]);
		expect(names('אין כזה בכלל')).toEqual([]);
	});

	it('finds every word in any order, and one letter only in the names', () => {
		expect(names('אוטומטית דחיסה')).toContain('cs.compact');
		const one = names('ז');
		expect(one.length).toBeLessThan(settingEntries.length / 2);
		expect(settingEntries.filter((entry) => one.includes(entry.title)).every((entry) => entry.name.includes('ז'))).toBe(true);
	});

	it('is a command of the search window, which tells the topic and a level that is higher than now', () => {
		const t = (key: string, params?: Record<string, unknown>) => `${key}${params ? JSON.stringify(params) : ''}`;
		const entry = settingEntries.find((item) => item.title === 'chat.maxTokens')!;
		let opened = '';
		const command = settingCommand({ t: t as never, level: 'basic' }, entry, (item) => (opened = item.title));
		expect(command).toMatchObject({ group: 'settings', label: 'chat.maxTokens', leaves: true });
		expect(command.hint).toBe('settings.chat, settings.inLevel{"level":"level.advanced"}');
		command.run();
		expect(opened).toBe('chat.maxTokens');
		expect(settingCommand({ t: t as never, level: 'advanced' }, entry, () => undefined).hint).toBe('settings.chat');
	});
});
