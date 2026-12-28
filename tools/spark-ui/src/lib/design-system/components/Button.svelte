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
	.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: var(--h-m); padding-inline: 14px; border-radius: var(--r-control); font-size: 14px; font-weight: 500; border: 1px solid transparent; background: var(--btn); color: var(--text); white-space: nowrap; text-decoration: none; }
	.btn:hover { background: var(--btn-hover); }
	.btn:active { background: var(--accent-soft); }
	.btn-primary { background: var(--strong); color: var(--on-strong); }
	.btn-primary:hover { background: var(--strong-hover); }
	.btn-primary:active { background: var(--strong-pressed); }
	.btn-ghost { background: transparent; color: var(--text-2); }
	.btn-ghost:hover { background: var(--fill); color: var(--text); }
	.btn-sm { height: var(--h-s); padding-inline: 10px; font-size: 13px; gap: 6px; }
	.btn-sm :global(svg.i) { width: 16px; height: 16px; }
	.btn-block { width: 100%; }
	.btn:disabled { opacity: .5; cursor: default; pointer-events: none; }
	.btn-danger { color: var(--danger); background: var(--danger-soft); }
	.btn-danger:hover { background: color-mix(in srgb, var(--danger-soft) 92%, var(--danger)); }
</style>
