<script lang="ts">
	import { untrack } from 'svelte';
	import { reducedMotion, settleTime, springCurve, springs } from '$lib/design-system/motion';
	import type { ThinkStep } from './think-now.svelte';

	// The timeline of a thinking: the line that the model writes now, and the ones before it that go up and out.
	interface Props {
		steps: readonly ThinkStep[];
	}

	let { steps }: Props = $props();
	const LINE = 28;
	let list = $state<HTMLElement | null>(null);
	let last = untrack(() => steps.at(-1)?.id);

	$effect(() => {
		const id = steps.at(-1)?.id;
		if (id === last) return;
		// The first line is there at once.
		const moves = last !== undefined && !reducedMotion();
		last = id;
		if (moves) untrack(() => list?.animate([{ transform: `translateY(${LINE}px)` }, { transform: 'none' }], { duration: settleTime(springs.smooth) * 1000, easing: springCurve(springs.smooth) }));
	});
</script>

<!-- It repeats the thinking, which a screen reader reads from its own region. -->
<div class="view" aria-hidden="true">
	<div class="steps" bind:this={list}>
		{#each steps as step (step.id)}<span class="step" dir="auto">{step.text}</span>{/each}
	</div>
</div>

<style>
	.view { position: relative; height: 100%; overflow: clip; overflow-clip-margin: 8px; }
	/* The line of time gets lost above, as the old lines do. */
	.view::before { content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; width: 2px; background: linear-gradient(transparent, var(--border) 40px); }
	.view::after { content: ''; position: absolute; bottom: 9px; inset-inline-start: -4px; width: 10px; height: 10px; border-radius: 50%; --corner: round; background: var(--accent); box-shadow: 0 0 0 3px var(--surface); }
	.steps { position: absolute; bottom: 0; inset-inline: 20px 0; display: grid; }
	.step { width: fit-content; max-width: 100%; line-height: 28px; font-size: 14px; color: var(--text); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; transition: opacity 260ms linear; }
	.step:nth-last-child(2) { opacity: .62; }
	.step:nth-last-child(3) { opacity: .34; }
	.step:nth-last-child(n + 4) { opacity: 0; }
</style>
