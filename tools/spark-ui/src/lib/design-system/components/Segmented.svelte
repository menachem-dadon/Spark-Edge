<script lang="ts" generics="T extends string">
	import { slidingMark } from '../mark.svelte';
	import type { SegmentedOption } from '../types';
	import Icon from './Icon.svelte';

	interface Props {
		options: readonly SegmentedOption<T>[];
		value: T;
		// Names the group for screen readers, for example the setting title.
		label?: string;
		labelledby?: string;
		describedby?: string;
		size?: 'md' | 'sm';
		// "line" has only a line under the chosen name. It is for a choice right under the tabs of a screen, so the two do not look alike.
		look?: 'box' | 'line';
		disabled?: boolean;
		onchange?: (value: T) => void;
	}

	let { options, value = $bindable(), label, labelledby, describedby, size = 'md', look = 'box', disabled = false, onchange }: Props = $props();
	let box = $state<HTMLElement | null>(null);
	slidingMark(() => box, () => value, '[aria-pressed="true"]');

	function choose(next: T) {
		if (next === value) return;
		value = next;
		onchange?.(next);
	}
</script>

<div class={['seg', size === 'sm' && 'sm', look === 'line' && 'line']} role="group" aria-label={label} aria-labelledby={labelledby} aria-describedby={describedby} bind:this={box}>
	{#each options as option (option.value)}
		<button type="button" aria-pressed={option.value === value} aria-label={option.bare ? option.label : undefined} {disabled} onclick={() => choose(option.value)}>
			{#if option.icon}<Icon name={option.icon} />{/if}{#if !option.bare}{option.label}{/if}{#if option.count !== undefined}<span class="count">{option.count}</span>{/if}
		</button>
	{/each}
</div>

<style>
	.seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--r-control); background: var(--trough); border: 1px solid transparent; }
	.seg button { height: var(--h-s); padding-inline: 12px; border-radius: calc(var(--r-s) - 3px); font-size: 13px; color: var(--text-2); display: inline-flex; align-items: center; gap: 6px; transition: background var(--m-fast) var(--ease), color var(--m-fast); }
	.seg button:hover { color: var(--text); }
	.seg button[aria-pressed="true"] { background: var(--seg-on); color: var(--accent); font-weight: 600; box-shadow: 0 0 0 1px var(--border); }
	.seg button .count { font-size: 12px; min-width: 18px; height: 18px; border-radius: 999px; --corner: round; background: var(--accent-soft); color: var(--accent); display: inline-grid; place-items: center; padding-inline: 5px; }
	.seg button:disabled { opacity: .55; cursor: not-allowed; }
	.seg button:disabled:hover { color: var(--text-2); }
	.seg.line { gap: 20px; padding: 0; border: 0; border-radius: 0; background: none; }
	.seg.line button { height: 40px; padding-inline: 2px; border-radius: 0; font-size: 14px; }
	.seg.line button[aria-pressed="true"] { background: none; box-shadow: inset 0 -2px var(--accent); }
	.seg.line button :global(svg.i) { width: 16px; height: 16px; }
	.seg.line button .count { background: var(--surface-2); color: var(--text-2); }
	.seg.sm { padding: 1px; }
	.seg.sm button { height: 24px; padding-inline: 10px; font-size: 12px; border-radius: calc(var(--r-s) - 2px); }
</style>
