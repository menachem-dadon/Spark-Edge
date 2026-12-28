<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { IconName } from '../icons';
	import CopyMark from './CopyMark.svelte';
	import Icon from './Icon.svelte';

	interface Props extends HTMLButtonAttributes {
		variant?: 'default' | 'primary' | 'ghost' | 'danger';
		size?: 'md' | 'sm';
		block?: boolean;
		icon?: IconName;
		// An icon after the text, for "go to" buttons. It flips in right-to-left text.
		iconEnd?: IconName;
		// An address outside the app: the button is a link that opens in the browser.
		href?: string;
		ref?: HTMLButtonElement | null;
		children?: Snippet;
	}

	let { variant = 'default', size = 'md', block = false, icon, iconEnd, href, type = 'button', ref = $bindable(null), class: className, children, ...rest }: Props = $props();
</script>

{#if href}
	<a {href} target="_blank" rel="noreferrer" class={['btn', variant !== 'default' && `btn-${variant}`, size === 'sm' && 'btn-sm', block && 'btn-block', className]} aria-label={rest['aria-label']}>
		{#if icon}<Icon name={icon} />{/if}{@render children?.()}{#if iconEnd}<Icon name={iconEnd} flip />{/if}
	</a>
{:else}
	<button bind:this={ref} {type} class={['btn', variant !== 'default' && `btn-${variant}`, size === 'sm' && 'btn-sm', block && 'btn-block', className]} {...rest}>
		{#if icon === 'copy' || icon === 'check'}<CopyMark done={icon === 'check'} />{:else if icon}<Icon name={icon} />{/if}{@render children?.()}{#if iconEnd}<Icon name={iconEnd} flip />{/if}
	</button>
{/if}

<style>
	.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 36px; padding-inline: 14px; border-radius: var(--r-control); font-size: 13.5px; font-weight: 500; border: 1px solid var(--border); background: var(--surface); color: var(--text); white-space: nowrap; text-decoration: none; }
	.btn:hover { background: var(--surface-2); }
	.btn:active { background: var(--accent-soft); }
	.btn-primary { background: var(--accent); border-color: transparent; color: var(--on-accent); }
	.btn-primary:hover { background: var(--accent-hover); }
	.btn-primary:active { background: var(--accent-pressed); }
	.btn-ghost { background: transparent; border-color: transparent; }
	.btn-ghost:hover { background: var(--fill-hover); }
	.btn-sm { height: 30px; padding-inline: 10px; font-size: 12.5px; border-radius: 8px; gap: 6px; }
	.btn-sm :global(svg.i) { width: 16px; height: 16px; }
	.btn-block { width: 100%; }
	.btn:disabled { opacity: .5; cursor: default; pointer-events: none; }
	.btn-danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 35%, var(--border)); }
	.btn-danger:hover { background: var(--danger-soft); }
</style>
