import { describe, expect, it } from 'vitest';
import { isLocale, localeInfo, locales, translate, type Message } from '$lib/i18n';
import { en } from '$lib/i18n/messages/en';
import { he as start } from '$lib/i18n/messages/he';
import { heActivity } from '$lib/i18n/messages/he-activity';
import { heAgents } from '$lib/i18n/messages/he-agents';
import { heDiscover } from '$lib/i18n/messages/he-discover';
import { heHelp } from '$lib/i18n/messages/he-help';

// All the Hebrew texts: those of the start, and those that come with their screens.
const he = { ...start, ...heActivity, ...heAgents, ...heDiscover, ...heHelp };

function placeholders(message: Message): string[] {
	const text = typeof message === 'string' ? message : Object.values(message).join(' ');
	return [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
}

describe('translations', () => {
	it('has the same keys in Hebrew and English', () => {
		expect(Object.keys(en).sort()).toEqual(Object.keys(he).sort());
	});

	it('has no empty message', () => {
		for (const locale of locales) {
			for (const [key, message] of Object.entries(locale === 'he' ? he : en)) {
				expect(typeof message === 'string' ? message.trim() : message.other.trim(), `${locale} ${key}`).not.toBe('');
			}
		}
	});

	it('uses the same placeholders in both languages', () => {
		for (const key of Object.keys(he) as (keyof typeof he)[]) expect(placeholders(en[key]), key).toEqual(placeholders(he[key]));
	});

	it('has no characters that the code style forbids', () => {
		for (const locale of locales) {
			for (const [key, message] of Object.entries(locale === 'he' ? he : en)) {
				expect(JSON.stringify(message), `${locale} ${key}`).not.toMatch(/[\u2014\u2026\u00d7\u2190-\u21ff]/);
			}
		}
	});

	// Wave UI-8: the English window speaks English only. The name of the Hebrew language stays in its own letters, so a
	// Hebrew reader finds it in the list of languages.
	it('writes English messages without Hebrew letters', () => {
		for (const [key, message] of Object.entries(en)) {
			const text = (typeof message === 'string' ? message : Object.values(message).join(' ')).replaceAll('\u05e2\u05d1\u05e8\u05d9\u05ea', '');
			expect(text, key).not.toMatch(/[\u0590-\u05FF]/);
		}
	});

	it('fills placeholders and formats numbers for the language', () => {
		expect(translate('en', 'gallery.menuChose', { item: 'Pin' })).toBe('Chosen: Pin');
		expect(translate('he', 'gallery.menuChose', { item: 'הצמדה' })).toBe('נבחר: הצמדה');
		expect(translate('en', 'gallery.frame', { theme: 'Dark', language: 'English' })).toBe('Dark · English');
	});

	it('sets the text direction for each language', () => {
		expect(localeInfo.he.dir).toBe('rtl');
		expect(localeInfo.en.dir).toBe('ltr');
		expect(isLocale('he')).toBe(true);
		expect(isLocale('fr')).toBe(false);
	});
});
