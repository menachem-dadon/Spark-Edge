import { untrack } from 'svelte';
import { stretch } from './column';

// A part of a conversation that opens and folds in motion (column.ts), also when it does so by itself. Call it while the component
// starts, for a part that has "hidden" while it is folded. `ready` runs when the page has changed and before anything moves.
export function stretching(part: () => HTMLElement | null, open: () => boolean, ready?: () => void): void {
	let was: boolean | undefined;
	let move: ReturnType<typeof stretch> | undefined;
	$effect.pre(() => {
		const now = open();
		untrack(() => {
			const node = part();
			if (node && was !== undefined && was !== now) move = stretch(node);
			was = now;
		});
	});
	$effect(() => {
		open();
		untrack(() => {
			if (move) ready?.();
			move?.();
			move = undefined;
		});
	});
}
