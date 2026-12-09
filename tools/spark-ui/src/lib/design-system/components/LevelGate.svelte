<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Level } from '$lib/state/preferences.svelte';
	import { useLevel } from '$lib/state/ui-scope';

	interface Props {
		// The lowest detail level that shows the content. Below it the content is not rendered at all.
		min: Level;
		children: Snippet;
	}

	let { min, children }: Props = $props();
	const level = useLevel();
</script>

{#if level.atLeast(min)}{@render children()}{/if}
