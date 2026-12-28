<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	// One choice in a Popover: a tile, a name, a detail line and an end mark. The chosen row is pressed.
	interface Props extends Omit<HTMLButtonAttributes, 'children'> {
		selected: boolean;
		lead: Snippet;
		title: string;
		detail?: Snippet;
		end?: Snippet;
	}

	let { selected, lead, title, detail, end, type = 'button', class: className, ...rest }: Props = $props();
</script>

<button {type} class={['menu-item', className]} aria-pressed={selected} {...rest}>
	<span class="lead">{@render lead()}</span>
	<span><span class="nm">{title}</span>{#if detail}<br />{@render detail()}{/if}</span>
	<span>{@render end?.()}</span>
</button>

<style>
	.menu-item { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; padding: 8px 10px; border-radius: calc(var(--r-m) - 6px); text-align: start; }
	.menu-item:hover, .menu-item:focus-visible { background: var(--fill-hover); }
	.menu-item[aria-pressed="true"] { background: var(--accent-soft); }
	.lead { display: grid; place-items: center; color: var(--text-2); }
	.menu-item[aria-pressed="true"] .lead { color: var(--accent); }
	.nm { font-weight: 600; font-size: 14px; }
</style>
