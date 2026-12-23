// Where a conversation keeps that it is a comparison: the two models, and the last answer of each one.
export const COMPARE_KEY = 'compare';

export interface SavedComparison {
	models: [string, string];
	answers: [string, string];
}

export function readComparison(settings: Record<string, unknown>): SavedComparison | null {
	const saved = settings[COMPARE_KEY] as Partial<SavedComparison> | undefined;
	const two = (value: unknown): value is [string, string] => Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === 'string');
	return saved && typeof saved === 'object' && two(saved.models) ? { models: [...saved.models], answers: two(saved.answers) ? [...saved.answers] : ['', ''] } : null;
}
