// What a screen shows while its content is on the way. A wait that ends soon shows nothing, so nothing flashes, and a shape that
// came stays for a moment, so it does not flash either (wave UI-17).
export const WAIT_HIDDEN_MS = 150;
export const WAIT_SHOWN_MS = 300;

export type WaitStage = 'hidden' | 'shape' | 'done';

// Call while the component starts. waiting() says whether the content is still on the way.
export function waits(waiting: () => boolean): { readonly stage: WaitStage } {
	let shown = $state(false);
	let since = 0;
	const on = $derived(waiting());
	$effect(() => {
		if (on === shown) return;
		const left = on ? WAIT_HIDDEN_MS : Math.max(0, WAIT_SHOWN_MS - (performance.now() - since));
		const timer = setTimeout(() => {
			if (on) since = performance.now();
			shown = on;
		}, left);
		return () => clearTimeout(timer);
	});
	return {
		get stage() {
			return shown ? 'shape' : on ? 'hidden' : 'done';
		}
	};
}
