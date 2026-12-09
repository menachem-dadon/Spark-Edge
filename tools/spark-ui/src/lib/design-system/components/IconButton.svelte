<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { IconName } from '../icons';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLButtonAttributes, 'children'> {
		icon: IconName;
		// The button has no visible text, so the label is what screen readers say.
		label: string;
		size?: 'md' | 'sm';
		flip?: boolean;
		pressed?: boolean;
		ref?: HTMLButtonElement | null;
	}

	let { icon, label, size = 'md', flip = false, pressed, type = 'button', ref = $bindable(null), class: className, ...rest }: Props = $props();
</script>

<button bind:this={ref} {type} class={['icon-btn', size === 'sm' && 'sm', className]} aria-label={label} aria-pressed={pressed} {...rest}>
	<Icon name={icon} {flip} />
</button>

<style>
	.icon-btn { width: 34px; height: 34px; display: inline-grid; place-items: center; border-radius: 9px; color: var(--text-2); flex: none; transition: background var(--m-fast) var(--ease), color var(--m-fast) var(--ease); }
	.icon-btn:hover { background: var(--fill); color: var(--text); }
	.icon-btn.sm { width: 30px; height: 30px; }
	.icon-btn.sm :global(svg.i) { width: 16px; height: 16px; }
	.icon-btn:disabled { opacity: .4; cursor: default; }
</style>
