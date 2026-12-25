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
export const localeInfo: Record<Locale, { dir: Direction; tag: string; selfName: string }> = {
	he: { dir: 'rtl', tag: 'he-IL', selfName: 'עברית' },
	en: { dir: 'ltr', tag: 'en-US', selfName: 'English' }
};

// Hebrew is a part of the start of the app. English comes only when it is the language of the window, so the start stays small.
const messages: Partial<Record<Locale, Messages>> = { he };

export const hasMessages = (locale: Locale): boolean => messages[locale] !== undefined;

// Call before a locale is used. Until then its texts are in Hebrew.
export async function loadMessages(locale: Locale): Promise<void> {
	if (locale === 'en' && !messages.en) messages.en = (await import('./messages/en')).en;
}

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

function template(locale: Locale, key: MessageKey, params?: Params): string {
	const message: Message = (messages[locale] ?? he)[key];
	if (typeof message === 'string') return message;
	const count = Number(params?.count ?? 0);
	return message[pluralForm(locale, count)] ?? message.other;
}

function formatParam(locale: Locale, value: string | number): string {
	return typeof value === 'number' ? new Intl.NumberFormat(localeInfo[locale].tag).format(value) : value;
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
	const text = template(locale, key, params);
	if (!params) return text;
	return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
		const value = params[name];
		return value === undefined ? whole : formatParam(locale, value);
	});
}

export interface MessagePart {
	text: string;
	// The part came from a parameter, so the UI can stress it (for example a number in bold).
	param?: string;
}

// The message split around its parameters, so a component can style each value in any word order.
export function translateParts(locale: Locale, key: MessageKey, params: Params): MessagePart[] {
	const parts: MessagePart[] = [];
	const text = template(locale, key, params);
	let last = 0;
	for (const match of text.matchAll(/\{(\w+)\}/g)) {
		const name = match[1] ?? '';
		const value = params[name];
		if (value === undefined) continue;
		if (match.index > last) parts.push({ text: text.slice(last, match.index) });
		parts.push({ text: formatParam(locale, value), param: name });
		last = match.index + match[0].length;
	}
	if (last < text.length) parts.push({ text: text.slice(last) });
	return parts;
}
