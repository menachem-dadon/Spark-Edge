<script lang="ts">
	import type { Snippet } from 'svelte';

	// The gray shape of content that is on the way, for the eye, and one line of text for a screen reader.
	interface Props {
		text: string;
		// Nothing shows in the first moment: the text is said, and the place stays empty.
		shape: boolean;
		// lines: words. rows: a list in a frame, with the height of a row. tiles: cards beside each other.
		kind?: 'lines' | 'rows' | 'tiles';
		count?: number;
		height?: number;
		children?: Snippet;
	}
	let { text, shape, kind = 'lines', count = 3, height = 56, children }: Props = $props();
	const widths = ['', 'w70', 'w50', 'w30'];
</script>

<p class="sr-only" role="status">{text}</p>
<div class={['waiting', kind, !shape && 'unseen']} aria-hidden="true" data-waiting={shape ? 'shape' : 'hidden'}>
	{#if children}
		{@render children()}
	{:else}
		{#each { length: count } as _, index (index)}
			{#if kind === 'lines'}<span class={['bone', widths[index % widths.length]]}></span>
			{:else}<div class="part" style:height="{height}px"><span class="bone w50"></span><span class="bone w30"></span></div>{/if}
		{/each}
	{/if}
</div>

<style>
	.waiting.unseen { visibility: hidden; }
	.lines { display: grid; gap: 10px; padding-block: 4px; max-width: 520px; }
	.rows { border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); overflow: hidden; }
	.rows .part + .part { border-block-start: 1px solid var(--line-soft); }
	.part { display: grid; gap: 8px; align-content: center; padding-inline: 16px; }
	.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
	.tiles .part { border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); }
</style>
