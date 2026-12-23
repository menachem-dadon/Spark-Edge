// The words and numbers of an exported file, in the language of the user.
import { formatBytes, formatNumber } from '$lib/format';
import type { I18n } from '$lib/state/ui-scope';
import type { ExportWords } from './document';

export function exportWords(i18n: I18n, dir: 'rtl' | 'ltr', modelName: (id: string) => string): ExportWords {
	const date = new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'long' });
	return {
		locale: i18n.locale,
		dir,
		you: i18n.t('export.you'),
		answer: i18n.t('export.answer'),
		untitled: i18n.t('chat.untitled'),
		thinking: i18n.t('export.thinkingTitle'),
		files: i18n.t('export.filesTitle'),
		about: (at, models) => [date.format(at), models, i18n.t('export.from')].filter(Boolean).join(' \u00b7 '),
		model: modelName,
		// The numbers of the engine card under an answer.
		engine: (timings, tools) => {
			const parts: string[] = [];
			if (timings?.predicted_per_second !== undefined) parts.push(i18n.t('chat.ecSpeed', { value: formatNumber(i18n.locale, timings.predicted_per_second, 1, 1) }));
			const read = (timings?.prompt_n ?? 0) + (timings?.cache_n ?? 0);
			if (timings?.cache_n && read > 0) parts.push(i18n.t('chat.ecCache', { value: `${Math.round((timings.cache_n / read) * 100)}%` }));
			if (timings?.drive_bytes) parts.push(i18n.t('chat.ecDrive', { value: formatBytes(i18n.locale, timings.drive_bytes) }));
			if (timings?.predicted_n) parts.push(i18n.t('chat.ecTokens', { count: timings.predicted_n }));
			if (tools.length) parts.push(i18n.t('export.tools', { names: tools.join(', ') }));
			return parts.join(' \u00b7 ');
		}
	};
}
