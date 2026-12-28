<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import type { IconName } from '../icons';
	import Icon from './Icon.svelte';

	// One action in a Menu or a ContextMenu (both use the same item part).
	interface Props {
		icon: IconName;
		// The icon points along the line, so it turns with the direction of the text.
		flip?: boolean;
		// An icon at the end of the item: "next" for an item that shows more items, "check" for the chosen one.
		end?: 'next' | 'check';
		// The menu stays open after the choice.
		stay?: boolean;
		// Red, for an action that deletes or removes.
		danger?: boolean;
		// A short hint at the end of the item, for example a key.
		hint?: string;
		disabled?: boolean;
		onSelect?: () => void;
		children: Snippet;
	}

	let { icon, flip = false, end, stay = false, danger = false, hint, disabled = false, onSelect, children }: Props = $props();
</script>

<DropdownMenu.Item {disabled} closeOnSelect={!stay} onSelect={() => onSelect?.()}>
	{#snippet child({ props })}
		<div {...props} class={['mi', danger && 'danger']}>
			<Icon name={icon} {flip} />{@render children()}{#if hint}<span class="n">{hint}</span>{/if}{#if end}<Icon name={end} flip={end === 'next'} class="end" />{/if}
		</div>
	{/snippet}
</DropdownMenu.Item>

<style>
	.mi { display: flex; align-items: center; gap: 10px; width: 100%; height: var(--h-m); padding-inline: 10px; border-radius: calc(var(--r-m) - 6px); font-size: 14px; text-align: start; color: var(--text); cursor: default; user-select: none; }
	.mi:hover, .mi[data-highlighted] { background: var(--fill); }
	.mi:focus { outline: none; }
	.mi:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
	.mi[data-disabled] { opacity: .5; }
	.mi :global(svg.i) { width: 16px; height: 16px; color: var(--text-2); flex: none; }
	.mi .n { margin-inline-start: auto; font-size: 12px; color: var(--text-2); }
	.mi :global(svg.i.end) { margin-inline-start: auto; }
	.mi.danger, .mi.danger :global(svg.i) { color: var(--danger); }
</style>
