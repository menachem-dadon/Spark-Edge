import { describe, expect, it } from 'vitest';
import { localeInfo } from '$lib/i18n';
import { panelOf, settingPanels } from '$lib/features/settings/panels';

describe('settings topics', () => {
	it('lists the nine topics of the prototype, in its order', () => {
		expect(settingPanels.map((item) => item.id)).toEqual(['general', 'appearance', 'chat', 'voice', 'storage', 'engine', 'privacy', 'keys', 'about']);
	});

	// Wave UI-8.2 (note 21): the screen opens on General, the first topic, and a link to a topic still opens it.
	it('opens the topic of the address, and General without one or for an unknown one', () => {
		expect(panelOf('storage')).toBe('storage');
		expect(panelOf('about')).toBe('about');
		expect(panelOf('appearance')).toBe('appearance');
		expect(panelOf(undefined)).toBe('general');
		expect(panelOf('nothing')).toBe('general');
	});

	it('every name and search word has a text in both languages', () => {
		for (const item of settingPanels) {
			for (const key of [item.label, ...item.keywords]) {
				expect(localeInfo.he.messages[key], key).toBeTruthy();
				expect(localeInfo.en.messages[key], key).toBeTruthy();
			}
		}
	});
});
