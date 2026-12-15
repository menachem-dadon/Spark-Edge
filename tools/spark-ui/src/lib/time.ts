// Times as the screens write them: "14:31:02", "today 13:40", "2 minutes ago", "1:14".
import { localeInfo, type Locale, type MessageKey, type Params } from '$lib/i18n';

type Translate = (key: MessageKey, params?: Params) => string;

export function clock(locale: Locale, ms: number, seconds = false): string {
	return new Intl.DateTimeFormat(localeInfo[locale].tag, { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hourCycle: 'h23' }).format(new Date(ms));
}

// Whole days between two moments, by the calendar of this computer.
export function daysBetween(ms: number, now: number): number {
	const start = (value: number) => {
		const local = new Date(value);
		return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
	};
	return Math.round((start(now) - start(ms)) / 86400000);
}

const date = (locale: Locale, ms: number) => new Intl.DateTimeFormat(localeInfo[locale].tag, { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(ms));

// "today", "yesterday" or the date.
export function day(locale: Locale, t: Translate, ms: number, now = Date.now()): string {
	const days = daysBetween(ms, now);
	return days === 0 ? t('time.todayOnly') : days === 1 ? t('time.yesterdayOnly') : date(locale, ms);
}

// "today 13:40", "yesterday 18:05", or the date with the hour.
export function moment(locale: Locale, t: Translate, ms: number, now = Date.now()): string {
	const days = daysBetween(ms, now);
	const time = clock(locale, ms);
	if (days === 0) return t('time.today', { time });
	if (days === 1) return t('time.yesterday', { time });
	return `${date(locale, ms)} ${time}`;
}

// "now", "2 minutes ago", "3 hours ago", "5 days ago".
export function ago(locale: Locale, t: Translate, ms: number, now = Date.now()): string {
	const seconds = Math.max(0, Math.round((now - ms) / 1000));
	if (seconds < 45) return t('time.now');
	const format = new Intl.RelativeTimeFormat(localeInfo[locale].tag);
	if (seconds < 3600) return format.format(-Math.max(1, Math.round(seconds / 60)), 'minute');
	if (seconds < 86400) return format.format(-Math.round(seconds / 3600), 'hour');
	return format.format(-Math.round(seconds / 86400), 'day');
}

// A length of time as a clock: "0:57", "1:14", "1:02:08".
export function stopwatch(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	const two = (value: number) => String(value).padStart(2, '0');
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	return hours > 0 ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}
