// Turns a failed request into a short message in the language of the UI.
import catalog from 'virtual:spark-errors';
import { translate, type Locale, type MessageKey } from '$lib/i18n';
import { ApiError } from './client';

export interface ErrorText {
	// What happened, in plain words.
	message: string;
	// The manager's own text, when it adds something. It is often in English, so it is shown as a detail only.
	detail?: string;
}

// The message of a Spark Edge error code (tools/sparkmoe/errors.json), or undefined for an unknown code.
export function codeMessage(code: string, locale: Locale): string | undefined {
	return catalog[code]?.[locale];
}

const byStatus: Partial<Record<number, MessageKey>> = {
	400: 'errors.invalid',
	403: 'errors.forbidden',
	404: 'errors.notFound',
	409: 'errors.conflict',
	503: 'errors.busy'
};

export function describeError(error: unknown, locale: Locale): ErrorText {
	if (error instanceof ApiError) {
		const known = error.code ? codeMessage(error.code, locale) : undefined;
		// the values of the error fill its message, such as the model of SE-REQ-MODEL-NOT-FOUND
		if (known) return { message: known.replace(/{(\w+)}/g, (whole, key: string) => (typeof error.details[key] === 'string' || typeof error.details[key] === 'number' ? String(error.details[key]) : whole)) };
		const key = byStatus[error.status] ?? 'errors.failed';
		const detail = error.message && error.message !== 'Error' ? error.message : undefined;
		return { message: translate(locale, key), detail };
	}
	// fetch rejects with a TypeError when the manager does not answer at all.
	if (error instanceof TypeError) return { message: translate(locale, 'errors.offline') };
	return { message: translate(locale, 'errors.failed'), detail: error instanceof Error ? error.message : undefined };
}

// One line for a toast: the message, and the manager's text after it when it adds something.
export function errorText(text: ErrorText): string {
	return text.detail && text.detail !== text.message ? `${text.message} (${text.detail})` : text.message;
}
