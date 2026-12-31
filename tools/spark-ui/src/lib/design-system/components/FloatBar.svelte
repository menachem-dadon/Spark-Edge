<script lang="ts">
	import type { Snippet } from 'svelte';

	// The place for what a change still needs (.banner), with the buttons for it. It is the last part of what scrolls, and floats
	// over its bottom, so nothing on the screen moves when a bar comes or goes. Its room at the end of the page is always there, so the
	// last part of the page is not covered. Two bars stand one above the other.
	interface Props {
		// Where a part higher in the page puts its bar: node.append.
		host?: HTMLElement | null;
		children?: Snippet;
	}

	let { host = $bindable(null), children }: Props = $props();
</script>

<div class="float-bar"><div class="stack" bind:this={host}>{@render children?.()}</div></div>

<style>
	/* Most of the room is the padding that every page has at its end. */
	.float-bar { position: sticky; bottom: 12px; z-index: 3; height: 52px; margin-block: 12px -48px; pointer-events: none; }
	.stack { position: absolute; bottom: 0; inset-inline: 0; display: grid; gap: 8px; }
	.stack > :global(*) { pointer-events: auto; }
	.stack > :global(.banner) { flex-wrap: wrap; gap: 8px 12px; margin: 0; background: linear-gradient(var(--accent-soft), var(--accent-soft)), var(--float); box-shadow: var(--float-shadow); }
	.stack > :global(.banner > svg.i) { flex: none; }
	@media (max-width: 1180px), (max-height: 539px) { .float-bar { margin-bottom: -28px; } }
	/* What sticks in a column that scrolls by itself stays above the padding of the column. */
	:global(.mcol) > .float-bar { bottom: calc(12px - var(--end)); margin-bottom: calc(8px - var(--end)); }
</style>
