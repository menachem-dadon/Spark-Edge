// The words, the color and the sign of each fit, and the numbers beside the memory bar. The same in every screen.
import type { IconName } from '$lib/design-system/icons';
import { formatBytes } from '$lib/format';
import type { Locale, MessageKey, Params } from '$lib/i18n';
import { division, type Fit, type FitProblem, type FitView } from './fit';

type Translate = (key: MessageKey, params?: Params) => string;

export const fitText: Record<Fit, 'model.fitOk' | 'model.fitTight' | 'model.fitSsd' | 'model.fitNone'> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', none: 'model.fitNone' };
export const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', none: 'fit-bad' };
export const fitIcon: Record<Fit, IconName> = { ok: 'check', tight: 'alert', ssd: 'bolt', none: 'alert' };

const lacks: Record<FitProblem, MessageKey> = { memory: 'mem.lacks', fixed: 'mem.lacksFixed', slow: 'mem.slow' };

// How much of the memory the model takes, or why it does not fit. Empty until the memory of the computer is known.
export function memoryWords(view: FitView, locale: Locale, t: Translate): string {
	if (view.usableBytes <= 0) return '';
	if (view.why) return t(lacks[view.why], { missing: formatBytes(locale, view.missingBytes) });
	return t('mem.of', { memory: formatBytes(locale, view.memoryBytes), usable: formatBytes(locale, view.usableBytes) });
}

// How a model that reads from the SSD is divided. Empty for a model that is whole in memory.
export function divisionWords(view: FitView, t: Translate): string {
	const parts = division(view);
	if (parts.drive + parts.card === 0) return '';
	return t(parts.card > 0 ? 'mem.dividedCard' : 'mem.divided', { memory: parts.memory, card: parts.card, drive: parts.drive });
}
