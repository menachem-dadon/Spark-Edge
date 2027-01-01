import { onDestroy } from 'svelte';

// How long the check mark of a copy stays, everywhere.
export const COPIED_MS = 2000;

// What was copied a moment ago: its button shows a check mark instead of a notice over the screen. Call while a component starts.
export function useCopied() {
	let key = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));
	return {
		mark(name = 'copy'): void {
			clearTimeout(timer);
			key = name;
			timer = setTimeout(() => (key = ''), COPIED_MS);
		},
		icon: (name = 'copy'): 'check' | 'copy' => (key === name ? 'check' : 'copy')
	};
}
