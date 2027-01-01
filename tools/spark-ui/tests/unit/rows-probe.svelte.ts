// A list outside of a component, for long-lists.test.ts.
import { flushSync } from 'svelte';
import { RowWindow, type ListRow } from '$lib/design-system/rows.svelte';

export interface ProbeOptions {
	name: string;
	rows: readonly ListRow[];
	list: HTMLElement;
	keep?: () => Iterable<string>;
	columns?: (width: number) => number;
	gap?: number;
	whole?: number;
}

export function rowsProbe({ name, rows: first, list, keep, columns, gap = 0, whole }: ProbeOptions) {
	let rows = $state.raw(first);
	let part!: RowWindow<ListRow>;
	const stop = $effect.root(() => {
		part = new RowWindow<ListRow>({ name, rows: () => rows, list: () => list, guess: () => 30, keep, columns, wide: (kind) => kind === 'title', gap: () => gap, whole });
	});
	flushSync();
	return {
		part,
		stop,
		set rows(value: readonly ListRow[]) {
			rows = value;
			flushSync();
		}
	};
}
