<script lang="ts">
	import { untrack } from 'svelte';

	// How much of a progress bar or a meter is full, from 0 to 1. The numbers come once in a while, and the bar goes to each new one
	// without a stop until the next, never beyond the last that arrived. No number is one that is not known yet: the bar stands in
	// its place when it comes, and does not grow from nothing.
	interface Props {
		value: number | null | undefined;
		// Every new number moves the bar for a moment only: for a bar that shows while the model works on this computer.
		brief?: boolean;
	}

	let { value, brief = false }: Props = $props();
	const SHORT = 250;
	const LONG = 1000;
	const at = $derived(Math.min(1, Math.max(0, value || 0)));
	let time = $state(SHORT);
	let changed = 0;
	$effect.pre(() => {
		const full = at >= 1;
		untrack(() => {
			const now = performance.now();
			time = brief || full || !changed ? SHORT : Math.min(LONG, Math.max(SHORT, now - changed));
			changed = now;
		});
	});
</script>

{#key value == null}<i class="fill" style:--at={at.toFixed(4)} style:transition-duration="{Math.round(time)}ms"></i>{/key}
