<script lang="ts">
	import Help from './Help.svelte';

	// The name of a screen or a panel, one line about it, and the whole explanation in the "?" beside the name.
	interface Props {
		title: string;
		level?: 1 | 2;
		// The name of a whole screen, also where it is not the first heading.
		screen?: boolean;
		short?: string;
		help?: string;
	}

	let { title, level = 1, screen = level === 1, short, help }: Props = $props();
</script>

<div class="titled"><svelte:element this={`h${level}`} class={screen ? 'page-title' : undefined}>{title}</svelte:element>{#if help}<Help name={title} text={help} />{/if}</div>
{#if short}<div class="page-sub">{short}</div>{/if}

<style>
	.titled { display: flex; align-items: center; gap: 4px; }
</style>
