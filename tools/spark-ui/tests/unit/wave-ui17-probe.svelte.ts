// A wait outside of a component, for wave-ui17.test.ts.
import { waits } from '$lib/design-system/waiting.svelte';

export function waitProbe(first: boolean) {
	let waiting = $state(first);
	let wait: ReturnType<typeof waits>;
	const stop = $effect.root(() => {
		wait = waits(() => waiting);
	});
	return {
		stop,
		get stage() {
			return wait.stage;
		},
		set waiting(value: boolean) {
			waiting = value;
		}
	};
}
