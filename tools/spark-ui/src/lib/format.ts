// Numbers as the prototype writes them: "182MB/s", "16GB", "3.1". Units stay in Latin letters in both languages.
import { localeInfo, type Locale } from '$lib/i18n';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export function formatNumber(locale: Locale, value: number, digits = 1, minimumDigits = 0): string {
	return new Intl.NumberFormat(localeInfo[locale].tag, { maximumFractionDigits: digits, minimumFractionDigits: minimumDigits }).format(value);
}

// One decimal under 100 (11.2GB), whole numbers above (117GB).
export function formatBytes(locale: Locale, bytes: number): string {
	if (bytes >= GB) return formatNumber(locale, bytes / GB, bytes >= 100 * GB ? 0 : 1) + 'GB';
	if (bytes >= MB) return formatNumber(locale, bytes / MB, 0) + 'MB';
	return formatNumber(locale, Math.max(0, bytes) / 1024, 0) + 'KB';
}

// 850, 6.1K
export function formatTokens(locale: Locale, tokens: number): string {
	return tokens >= 1000 ? formatNumber(locale, tokens / 1000) + 'K' : String(tokens);
}

// Gigabytes without the unit, for "11.2 of 16GB".
export function formatGigabytes(locale: Locale, bytes: number): string {
	return formatNumber(locale, bytes / GB, bytes >= 100 * GB ? 0 : 1);
}

export function formatRate(locale: Locale, bytesPerSecond: number): string {
	return formatBytes(locale, bytesPerSecond) + '/s';
}
