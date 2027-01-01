<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { bodyFollows } from '../frame-first.svelte';

	// The frame of a main screen (wave UI-8.2): the head (title, buttons, tabs) stays in place, and only the body scrolls.
	interface Props {
		// None where the name of the screen stands above it, as in the chat.
		head?: Snippet;
		children: Snippet;
		// A column beside the body that stays in its place while the body scrolls. Then no line stands under the head: it would cross
		// the column that does not scroll.
		side?: Snippet;
		// When this value changes (for example the tab), the body goes back to its top.
		scrollKey?: unknown;
		// For a page that is a region of its own, such as the models area.
		section?: boolean;
	}

	let { head, children, side, scrollKey, section = false }: Props = $props();
	let body = $state<HTMLElement | null>(null);
	let scrolled = $state(false);
	const rest = bodyFollows();

	let shown = untrack(() => scrollKey);
	$effect(() => {
		const next = scrollKey;
		untrack(() => {
			// At first the body may already stand where the user left it.
			if (!body || next === shown) return;
			shown = next;
			body.scrollTop = 0;
			scrolled = false;
		});
	});
</script>

<svelte:element this={section ? 'section' : 'div'} class="page" data-scrolled={scrolled && !side ? '' : undefined}>
	<div class={['page-top', !head && 'bare']}><div class="page-inner">{@render head?.()}</div></div>
	{#if side}
		<div class="page-split beside">
			<div class="page-inner mgrid">
				<div class="mcol" bind:this={body} onscroll={() => (scrolled = (body?.scrollTop ?? 0) > 0)}>{#if rest.here}{@render children()}{/if}</div>
				<div class="side-col">{#if rest.here}{@render side()}{/if}</div>
			</div>
		</div>
	{:else}
		<div class="page-scroll" bind:this={body} onscroll={() => (scrolled = (body?.scrollTop ?? 0) > 0)}><div class="page-inner">{#if rest.here}{@render children()}{/if}</div></div>
	{/if}
</svelte:element>

<style>
	/* One column: the two scroll as one. */
	@media (max-width: 1180px) {
		.beside { overflow: auto; overscroll-behavior: none; scrollbar-gutter: stable; }
		.beside > .page-inner { height: auto; padding-bottom: 40px; }
		.beside > .mgrid { grid-template-columns: minmax(0, 1fr); }
		.beside :is(.mcol, .side-col) { overflow: visible; scrollbar-gutter: auto; --end: 0px; }
	}
	@media (max-width: 1180px) and (max-height: 539px) { .beside { overflow: visible; scrollbar-gutter: auto; } }
</style>
