import { useToast } from '$lib/design-system/toast.svelte';
import { useI18n } from './ui-scope';

const SAVED_MS = 2000;

export interface RowMark {
	changed: boolean;
	saved: boolean;
	// Why the last change of the row was not saved.
	problem?: string;
	onReset: () => void;
}

export interface RowMarks<T extends object> {
	// Call it when the manager has the new values: their rows show "Saved" for a moment.
	saved(patch: Partial<T>): void;
	// Call it when they were not saved: their rows say so and why, until the next change.
	failed(patch: Partial<T>, why: string): void;
	// The props of the row of these settings. Without defaults, as on an older manager, the row has no marks.
	row(...keys: (keyof T)[]): Partial<RowMark>;
}

// A value that is not there, an empty text and an empty list are the same.
const plain = (value: unknown) => (value === null || value === '' || (typeof value === 'object' && !Object.keys(value).length) ? undefined : value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

// "Saved", "Not saved" and the arrow back to the default beside each setting of a panel (SettingRow.svelte shows them).
export function useRowMarks<T extends object>(values: () => Partial<T> | null | undefined, defaults: () => Partial<T> | undefined, save: (patch: Partial<T>) => unknown): RowMarks<T> {
	const toast = useToast();
	const i18n = useI18n();
	let last = $state.raw<readonly string[]>([]);
	let lost = $state.raw<{ keys: readonly string[]; why: string }>({ keys: [], why: '' });
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		saved(patch) {
			lost = { keys: [], why: '' };
			last = Object.keys(patch);
			toast.say(i18n.t('common.saved'));
			clearTimeout(timer);
			timer = setTimeout(() => (last = []), SAVED_MS);
		},
		failed(patch, why) {
			if (!defaults()) return toast.show(why, { tone: 'error' });
			last = [];
			lost = { keys: Object.keys(patch), why };
			toast.say(why);
		},
		row(...keys) {
			const usual = defaults();
			if (!usual) return {};
			const now = values();
			return {
				changed: Boolean(now) && keys.some((key) => now![key] !== undefined && !same(now![key], usual[key])),
				saved: keys.some((key) => last.includes(key as string)),
				problem: keys.some((key) => lost.keys.includes(key as string)) ? lost.why : undefined,
				onReset: () => void save(Object.fromEntries(keys.map((key) => [key, usual[key]])) as Partial<T>)
			};
		}
	};
}
