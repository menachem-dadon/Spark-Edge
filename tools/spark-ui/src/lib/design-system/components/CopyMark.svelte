<script lang="ts">
	import { cubicOut } from 'svelte/easing';
	import { reducedMotion, swap } from '../motion';
	import Icon from './Icon.svelte';

	// The icon of a copy button. After a copy the two pages shrink away and a check mark is drawn in their place, and back.
	interface Props {
		done: boolean;
	}

	let { done }: Props = $props();

	// Longer than the line of the check mark.
	const LINE = 26;
	const drawn = (_node: Element) => (reducedMotion() ? { duration: 100, css: (t: number) => `opacity: ${t}` } : { duration: 260, easing: cubicOut, css: (t: number) => `stroke-dasharray: ${LINE}; stroke-dashoffset: ${LINE * (1 - t)}` });
</script>

<span class="mark">
	{#if done}<span in:drawn out:swap><Icon name="check" /></span>{:else}<span in:swap out:swap><Icon name="copy" /></span>{/if}
</span>

<style>
	.mark { display: inline-grid; flex: none; }
	.mark > span { grid-area: 1 / 1; display: grid; }
</style>
