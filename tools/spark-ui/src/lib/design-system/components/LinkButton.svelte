<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { IconName } from '../icons';
	import Icon from './Icon.svelte';

	interface Props extends HTMLButtonAttributes {
		iconEnd?: IconName;
		children?: Snippet;
	}

	let { iconEnd, type = 'button', class: className, children, ...rest }: Props = $props();
</script>

<button {type} class={['link-btn', className]} {...rest}>{@render children?.()}{#if iconEnd}<Icon name={iconEnd} flip />{/if}</button>

<style>
	.link-btn { display: inline-flex; align-items: center; gap: 4px; color: var(--accent); font-size: 12.5px; font-weight: 600; }
	.link-btn:hover { text-decoration: underline; }
	.link-btn :global(svg.i) { width: 14px; height: 14px; }
</style>
