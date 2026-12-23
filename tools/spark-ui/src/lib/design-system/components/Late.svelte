<script lang="ts" generics="Module">
	import type { Snippet } from 'svelte';

	// A window that most starts never open. Its code loads when it opens for the first time, so the program itself opens fast.
	// Afterwards it stays, so it closes with its motion and gives the focus back.
	interface Props {
		when: boolean;
		load: () => Promise<Module>;
		children: Snippet<[Module]>;
	}
	let { when, load, children }: Props = $props();

	let wanted = $state(false);
	$effect.pre(() => {
		if (when) wanted = true;
	});
</script>

{#if wanted}
	{#await load() then module}{@render children(module)}{/await}
{/if}
