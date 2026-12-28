<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { roll } from '$lib/design-system/motion';
	import { stepOf } from './think-steps';

	// Beside the button of a folded thinking: what the model thinks about now, in one line. Each step rolls up and the next one comes
	// in its place, and it stays long enough to be read.
	interface Props {
		text: string;
	}

	let { text }: Props = $props();
	const STAYS_MS = 2200;
	const LOOK_MS = 200;
	let step = $state(untrack(() => stepOf(text)));
	let timer = 0;
	let changed = performance.now();

	$effect(() => {
		void text;
		// The first step does not wait for another one.
		timer ||= window.setTimeout(look, untrack(() => step) ? Math.max(LOOK_MS, changed + STAYS_MS - performance.now()) : LOOK_MS);
	});
	function look() {
		timer = 0;
		const next = stepOf(text);
		if (!next || next === step) return;
		changed = performance.now();
		step = next;
	}
	onDestroy(() => clearTimeout(timer));
</script>

<!-- It repeats the thinking, which a screen reader reads from its own region. -->
<span class="think-line" aria-hidden="true">
	{#key step}<span class="step" dir="auto" in:roll out:roll>{step}</span>{/key}
</span>

<style>
	.think-line { flex: 1; min-width: 0; height: var(--h-s); overflow: clip; display: grid; align-items: center; font-size: 13px; color: var(--text-2); mask-image: linear-gradient(transparent, #000 6px calc(100% - 6px), transparent); }
	/* It stands next to the button in every language, also when its own words go the other way. */
	.step { grid-area: 1 / 1; justify-self: start; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 30px; }
</style>
