<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { IconName } from '../icons';
	import { tip as described } from '../tip';
	import CopyMark from './CopyMark.svelte';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLButtonAttributes, 'children'> {
		icon: IconName;
		// The button has no visible text, so the label is what screen readers say.
		label: string;
		// Shown under the button after a moment. The label, unless there is more to say.
		tip?: string;
		// The keys that do the same, such as "Ctrl+N". They stand beside the tip.
		keys?: string;
		size?: 'md' | 'sm';
		flip?: boolean;
		pressed?: boolean;
		ref?: HTMLButtonElement | null;
	}

	let { icon, label, tip = label, keys, size = 'md', flip = false, pressed, type = 'button', ref = $bindable(null), class: className, ...rest }: Props = $props();
</script>

<button bind:this={ref} {type} class={['icon-btn', size === 'sm' && 'sm', className]} aria-label={label} aria-keyshortcuts={keys?.replace('Ctrl', 'Control').replace('Esc', 'Escape')} aria-pressed={pressed} {...(tip === label ? { 'data-tip': label } : described(tip))} data-tip-keys={keys} {...rest}>
	{#if icon === 'copy' || icon === 'check'}<CopyMark done={icon === 'check'} />{:else}<Icon name={icon} {flip} />{/if}
</button>

<style>
	.icon-btn { width: var(--h-m); height: var(--h-m); display: inline-grid; place-items: center; border-radius: var(--r-s); color: var(--text-2); flex: none; }
	.icon-btn:hover { background: var(--fill); color: var(--text); }
	.icon-btn.sm { width: var(--h-s); height: var(--h-s); }
	.icon-btn.sm :global(svg.i) { width: 16px; height: 16px; }
	.icon-btn:disabled { opacity: .4; cursor: default; }
</style>
