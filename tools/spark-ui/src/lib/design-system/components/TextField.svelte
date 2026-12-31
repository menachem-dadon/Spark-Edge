<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLInputAttributes, 'value'> {
		value?: string | number | null;
		// "mono" is for paths and code (always left to right). "num" is a short number box.
		variant?: 'text' | 'mono' | 'num';
		// Adds the search icon at the start of the field.
		search?: boolean;
		// What the value means, such as "All layers" for 0. It stands after the value while nobody writes in the field.
		says?: string;
		ref?: HTMLInputElement | null;
	}

	let { value = $bindable(''), variant = 'text', search = false, says, ref = $bindable(null), dir, class: className, ...rest }: Props = $props();
	// An empty field has the direction of the screen, so its example reads well. With "auto" it would be left to right.
	const direction = $derived(dir === 'auto' && !value ? undefined : dir);
	let inUse = $state(false);
	const said = $derived(says && !inUse && value !== '' ? `\u200e${value} · ${says}` : undefined);
</script>

{#if search}
	<label class="search">
		<Icon name="search" />
		<input bind:this={ref} bind:value class={['field', className]} dir={direction} {...rest} />
	</label>
{:else}
	<input bind:this={ref} bind:value={() => said ?? value, (next) => (value = next)} onfocusin={() => (inUse = true)} onfocusout={() => (inUse = false)} class={['field', said && 'said', variant === 'mono' && 'mono', variant === 'num' && 'num', className]} dir={direction} {...rest} />
{/if}

<style>
	.field { height: var(--h-l); width: 100%; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); padding-inline: 12px; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.field:disabled { opacity: .55; cursor: not-allowed; }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
	.num { width: 96px; direction: ltr; text-align: center; }
	.field.said { direction: inherit; }
	.search { position: relative; display: block; }
	.search > :global(svg.i) { position: absolute; inset-inline-start: 11px; top: 50%; translate: 0 -50%; color: var(--text-2); width: 16px; height: 16px; pointer-events: none; }
	.search .field { padding-inline-start: 34px; }
</style>
