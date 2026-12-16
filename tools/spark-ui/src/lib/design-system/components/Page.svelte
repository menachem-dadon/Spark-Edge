<script lang="ts">
	import { untrack, type Snippet } from 'svelte';

	// The frame of a main screen (wave UI-8.2): the head (title, buttons, tabs) stays in place, and only the body scrolls.
	interface Props {
		head: Snippet;
		children: Snippet;
		// When this value changes (for example the tab), the body goes back to its top.
		scrollKey?: unknown;
		// For a page that is a region of its own, such as the models area.
		section?: boolean;
	}

	let { head, children, scrollKey, section = false }: Props = $props();
	let body = $state<HTMLElement | null>(null);
	let scrolled = $state(false);

	$effect(() => {
		void scrollKey;
		untrack(() => {
			if (!body) return;
			body.scrollTop = 0;
			scrolled = false;
		});
	});
</script>

<svelte:element this={section ? 'section' : 'div'} class="page" data-scrolled={scrolled ? '' : undefined}>
	<div class="page-top"><div class="page-inner">{@render head()}</div></div>
	<div class="page-scroll" bind:this={body} onscroll={() => (scrolled = (body?.scrollTop ?? 0) > 0)}><div class="page-inner">{@render children()}</div></div>
</svelte:element>
