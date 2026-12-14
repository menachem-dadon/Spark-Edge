// The groups of the conversation list (pinned, today, yesterday, this week, earlier) and the short time
// at the end of each row, as in the approved prototype.
import { localeInfo, type Locale } from '$lib/i18n';
import type { ConversationSummary } from './types';

export type ListGroup = 'pinned' | 'today' | 'yesterday' | 'week' | 'older';

export const groupOrder: readonly ListGroup[] = ['pinned', 'today', 'yesterday', 'week', 'older'];

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(time: number): number {
	const date = new Date(time);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}

export function groupOf(item: Pick<ConversationSummary, 'pinned' | 'updated_at'>, now: number): ListGroup {
	if (item.pinned) return 'pinned';
	const today = startOfDay(now);
	if (item.updated_at >= today) return 'today';
	if (item.updated_at >= today - DAY) return 'yesterday';
	if (item.updated_at >= today - 6 * DAY) return 'week';
	return 'older';
}

export function groupList(items: readonly ConversationSummary[], now: number): { group: ListGroup; items: ConversationSummary[] }[] {
	const sorted = [...items].sort((a, b) => b.updated_at - a.updated_at);
	return groupOrder
		.map((group) => ({ group, items: sorted.filter((item) => groupOf(item, now) === group) }))
		.filter((entry) => entry.items.length > 0);
}

// "now" for the last minute, the hour today, the weekday this week, the date before that.
export function whenLabel(time: number, now: number, locale: Locale, words: { now: string; yesterday: string }): string {
	if (now - time < 60 * 1000) return words.now;
	const tag = localeInfo[locale].tag;
	const today = startOfDay(now);
	if (time >= today) return new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' }).format(time);
	if (time >= today - DAY) return words.yesterday;
	if (time >= today - 6 * DAY) return new Intl.DateTimeFormat(tag, { weekday: 'short' }).format(time);
	return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'numeric' }).format(time);
}

// The search text split around the matches, so the list can mark each one.
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return [{ text, hit: false }];
	const parts: { text: string; hit: boolean }[] = [];
	const lower = text.toLocaleLowerCase();
	let at = 0;
	while (at < text.length) {
		const found = lower.indexOf(needle, at);
		if (found < 0) break;
		if (found > at) parts.push({ text: text.slice(at, found), hit: false });
		parts.push({ text: text.slice(found, found + needle.length), hit: true });
		at = found + needle.length;
	}
	if (at < text.length) parts.push({ text: text.slice(at), hit: false });
	return parts;
}
