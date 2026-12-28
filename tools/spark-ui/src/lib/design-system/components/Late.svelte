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

	// Code that did not come (the manager was away for a moment) is asked for again at the next opening.
	const code = () =>
		load().catch((reason: unknown) => {
			wanted = false;
			throw reason;
		});
</script>

{#if wanted}
	{#await code() then module}{@render children(module)}{/await}
{/if}
