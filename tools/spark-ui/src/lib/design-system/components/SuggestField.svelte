<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import TextField from './TextField.svelte';

	// A text field that offers values while the user types, for example the files that a server knows. Any other text is fine too.
	interface Props extends Omit<ComponentProps<typeof TextField>, 'value' | 'search' | 'ref' | 'list' | 'oninput'> {
		value: string;
		suggestions: readonly string[];
		// Every change of the text, typed or chosen.
		onType: (value: string) => void;
	}

	let { value, suggestions, onType, ...rest }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	let wanted = $state(false);
	// The option that the arrows are on. -1: the text of the field.
	let at = $state(-1);
	let list = $state<HTMLElement | null>(null);

	const offered = $derived(suggestions.filter((item) => item !== value));
	const open = $derived(wanted && offered.length > 0);
	$effect(() => {
		void offered;
		at = -1;
	});
	$effect(() => {
		if (!list || open === list.matches(':popover-open')) return;
		if (open) list.showPopover();
		else list.hidePopover();
	});
	$effect(() => {
		if (at >= 0) list?.children[at]?.scrollIntoView({ block: 'nearest' });
	});

	function choose(item: string) {
		wanted = false;
		onType(item);
	}

	function keydown(event: KeyboardEvent) {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (step && !open) wanted = true;
		else if (step) at = at + step < -1 ? offered.length - 1 : at + step >= offered.length ? -1 : at + step;
		else if (open && event.key === 'Enter' && at >= 0) choose(offered[at]!);
		else if (open && event.key === 'Escape') {
			// It closes the list, and not the window around it.
			event.stopPropagation();
			wanted = false;
		} else return;
		event.preventDefault();
	}
</script>

<div class="offers" style:anchor-name="--{uid}">
	<TextField {...rest} {value} role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded={open} aria-controls="{uid}-list" aria-activedescendant={open && at >= 0 ? `${uid}-${at}` : undefined} oninput={(event) => ((wanted = true), onType(event.currentTarget.value))} onkeydown={keydown} onblur={() => (wanted = false)} />
	<div class="list" id="{uid}-list" role="listbox" aria-label={i18n.t('select.options')} popover="manual" style:position-anchor="--{uid}" bind:this={list} data-fades="menu">
		{#each offered as item, index (item)}
			<!-- The focus stays in the field, and its keys are in keydown(). -->
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div id="{uid}-{index}" role="option" aria-selected={index === at} onmousedown={(event) => (event.preventDefault(), choose(item))}><bdi>{item}</bdi></div>
		{/each}
	</div>
</div>

<style>
	.offers { flex: 1; min-width: 0; }
	.list { position: fixed; inset: auto; inset-block-start: anchor(end); inset-inline-start: anchor(start); width: anchor-size(width); max-height: 220px; margin: 4px 0; padding-block: 6px; padding-inline: 6px max(0px, 6px - var(--bar, 0px)); border: 1px solid transparent; border-radius: var(--r-m); background: var(--float); color: var(--text); box-shadow: var(--float-shadow); overflow-y: auto; scrollbar-gutter: stable; overscroll-behavior: contain; position-try-fallbacks: flip-block; font-size: 14px; }
	.list > div { padding: 7px 10px; border-radius: var(--r-s); cursor: pointer; overflow-wrap: anywhere; }
	.list > div:hover, .list > [aria-selected='true'] { background: var(--fill); }
	.list > [aria-selected='true'] { outline: 2px solid var(--focus); outline-offset: -2px; }
</style>
