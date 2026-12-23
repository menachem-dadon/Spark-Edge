<script lang="ts">
	import { partsOf } from './variables';

	// The text of a prompt, with its variables in color.
	let { text }: { text: string } = $props();
</script>

{#each partsOf(text) as part, index (index)}{#if part.variable}<span class="pvar">{part.text}</span>{:else}{part.text}{/if}{/each}

<style>
	.pvar { color: var(--brand); background: var(--brand-soft); border-radius: 4px; padding-inline: 3px; font-weight: 600; }
</style>
