<script lang="ts" generics="T extends string">
	import { tick, untrack, type Snippet } from 'svelte';
	import { foldSearch } from '$lib/features/chat/search';
	import { useI18n } from '$lib/state/ui-scope';
	import { slidingMark } from '../mark.svelte';
	import type { SelectOption } from '../types';
	import Icon from './Icon.svelte';
	import Popover from './Popover.svelte';

	// The list of a Select that is too long to read through, such as models or languages: a search, and the options that it finds.
	// The focus stays in the search, and the arrows move between the options.
	interface Props {
		options: readonly SelectOption<T>[];
		value: T;
		label?: string;
		// The closed field. Spread the props on a button.
		field: Snippet<[Record<string, unknown>]>;
		onchange?: (value: T) => void;
	}

	let { options, value = $bindable(), label, field, onchange }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	const PAGE = 8;
	const WIDTH = 280;

	let open = $state(false);
	let query = $state('');
	let at = $state(0);
	let search = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	let width = $state(WIDTH);

	// Every word must be in the name, in any place.
	const found = $derived.by(() => {
		const words = foldSearch(query).split(/\s+/).filter(Boolean);
		return words.length ? options.filter((option) => words.every((word) => foldSearch(`${option.label} ${option.hint ?? ''}`).includes(word))) : options;
	});
	const idOf = (index: number) => `${uid}-option-${index}`;
	let moves = $state(0);
	slidingMark(() => list, () => moves, '[data-at]', { reach: 1.2, items: () => query });

	// A new opening starts at the chosen option, and a new search at its first result.
	$effect.pre(() => {
		if (!open) return;
		untrack(() => {
			query = '';
			at = Math.max(0, options.findIndex((option) => option.value === value));
		});
	});
	$effect(() => {
		void at;
		void query;
		if (open) list?.querySelector('[data-at]')?.scrollIntoView({ block: 'nearest' });
	});

	function point(index: number) {
		if (index === at) return;
		at = index;
		moves += 1;
	}

	function choose(option: SelectOption<T> | undefined) {
		if (!option) return;
		open = false;
		if (option.value === value) return;
		value = option.value;
		onchange?.(option.value);
	}

	function keydown(event: KeyboardEvent) {
		const last = found.length - 1;
		const next = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + PAGE, PageUp: at - PAGE, ...(event.ctrlKey ? { Home: 0, End: last } : {}) }[event.key as 'ArrowDown'];
		if (next !== undefined) point(Math.max(0, Math.min(last, next)));
		else if (event.key === 'Enter' && !event.isComposing) choose(found[at]);
		else return;
		event.preventDefault();
	}

	// As in every list of choices: the arrows open it, and a letter starts a search.
	async function fieldKey(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || (event.altKey && !event.key.startsWith('Arrow'))) return;
		const letter = event.key.length === 1 && event.key !== ' ' ? event.key : '';
		if (!letter && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		// The search takes the focus a moment after the list opens. Until then the keys still come here.
		if (open && !letter) return keydown(event);
		event.preventDefault();
		const typed = open ? query : '';
		open = true;
		await tick();
		if (!letter) return;
		query = typed + letter;
		at = 0;
	}

	const wide = (event: Event) => (width = Math.max(WIDTH, (event.currentTarget as HTMLElement).offsetWidth));
</script>

<Popover label={label ?? i18n.t('select.options')} align="start" {width} bind:open onOpenFocus={() => search?.focus()}>
	{#snippet trigger({ props })}{@render field({ ...props, type: 'button', role: 'combobox', 'aria-controls': open ? `${uid}-list` : undefined, onkeydown: fieldKey, onfocus: wide, onpointerdown: wide })}{/snippet}
	<div class="find">
		<Icon name="search" />
		<input bind:this={search} bind:value={query} type="text" role="combobox" autocomplete="off" spellcheck="false" placeholder={i18n.t('select.search')} aria-label={i18n.t('select.search')} aria-expanded="true" aria-controls="{uid}-list" aria-autocomplete="list" aria-activedescendant={found.length ? idOf(at) : undefined} oninput={() => (at = 0)} onkeydown={keydown} />
	</div>
	<p class="sr-only" role="status">{query ? i18n.t('select.found', { count: found.length }) : ''}</p>
	{#if !found.length}<p class="none">{i18n.t('select.none')}</p>{/if}
	<!-- The list scrolls, so it takes a tab stop of its own and answers the same keys as the search. -->
	<div class="list" id="{uid}-list" role="listbox" tabindex="0" aria-label={label ?? i18n.t('select.options')} aria-activedescendant={found.length ? idOf(at) : undefined} bind:this={list} onkeydown={keydown}>
		{#each found as option, index (option.value)}
			<!-- An option takes no tab stop, and its keys are in keydown(). -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div class="option" id={idOf(index)} role="option" tabindex="-1" aria-selected={option.value === value} data-value={option.value} data-at={index === at ? '' : undefined} onclick={() => choose(option)} onmousemove={() => point(index)}>
				<span class="words"><bdi>{option.label}</bdi>{#if option.hint}<small>{option.hint}</small>{/if}</span>{#if option.value === value}<Icon name="check" />{/if}
			</div>
		{/each}
	</div>
</Popover>

<style>
	.find { display: flex; align-items: center; gap: 8px; height: var(--h-m); margin: 2px 2px 6px; padding-inline: 10px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); }
	.find:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
	.find :global(svg.i) { width: 15px; height: 15px; color: var(--text-2); flex: none; }
	.find input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--text); font-size: 14px; outline: none; }
	.list { max-height: min(320px, max(120px, calc(var(--bits-floating-available-height, 100dvh) - 70px))); overflow-y: auto; scrollbar-gutter: stable; overscroll-behavior: contain; scroll-padding-block: 4px; }
	.list:focus { outline: none; }
	.list:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; border-radius: var(--r-s); }
	.option { display: flex; align-items: center; gap: 10px; min-height: var(--h-m); padding: 6px 10px; border-radius: calc(var(--r-m) - 6px); font-size: 14px; cursor: pointer; }
	.option[data-at] { background: var(--fill); }
	.words { flex: 1; min-width: 0; display: grid; overflow-wrap: anywhere; }
	.words small { font-size: 12px; color: var(--text-2); }
	.option :global(svg.i) { width: 16px; height: 16px; flex: none; color: var(--accent); }
	.none { margin: 8px 10px; font-size: 13px; color: var(--text-2); }
</style>
