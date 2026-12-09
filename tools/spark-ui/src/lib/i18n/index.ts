import { en } from './messages/en';
import { he } from './messages/he';

export type Locale = 'he' | 'en';
export type Direction = 'rtl' | 'ltr';

// A plural message picks its form from Intl.PluralRules for the active language. "other" is always required.
export type PluralMessage = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Message = string | PluralMessage;
export type MessageKey = keyof typeof he;
export type Messages = { readonly [K in MessageKey]: Message };
export type Params = Record<string, string | number>;

export const locales: readonly Locale[] = ['he', 'en'];

// selfName is the language's name in that language, so a user can find it whatever the current language is.
export const localeInfo: Record<Locale, { dir: Direction; tag: string; selfName: string; messages: Messages }> = {
	he: { dir: 'rtl', tag: 'he-IL', selfName: 'עברית', messages: he },
	en: { dir: 'ltr', tag: 'en-US', selfName: 'English', messages: en }
};

export function isLocale(value: unknown): value is Locale {
	return value === 'he' || value === 'en';
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

function pluralForm(locale: Locale, count: number): Intl.LDMLPluralRule {
	let rules = pluralRules.get(locale);
	if (!rules) {
		rules = new Intl.PluralRules(localeInfo[locale].tag);
		pluralRules.set(locale, rules);
	}
	return rules.select(count);
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
	const message = localeInfo[locale].messages[key];
	let text: string;
	if (typeof message === 'string') text = message;
	else {
		const count = Number(params?.count ?? 0);
		text = message[pluralForm(locale, count)] ?? message.other;
	}
	if (!params) return text;
	const number = new Intl.NumberFormat(localeInfo[locale].tag);
	return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
		const value = params[name];
		if (value === undefined) return whole;
		return typeof value === 'number' ? number.format(value) : value;
	});
}
