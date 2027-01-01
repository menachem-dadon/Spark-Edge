<script lang="ts">
	import { goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { libraryFit } from '$lib/features/models/fit';
	import { fitClass, fitText } from '$lib/features/models/fit-words';
	import { forChat, isLoaded, runtimeStatus, speedOf } from '$lib/features/models/model-info';
	import { groupByVendor, makerImage, userImage, vendorOf } from '$lib/features/models/vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { tip } from '$lib/design-system/tip';
	import { fileNameOf } from '$lib/features/models/model-names';
	import ModelTags from '$lib/features/models/ModelTags.svelte';
	import { readAppearance } from '$lib/state/appearance';
	import { formatNumber } from '$lib/format';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { menuClosed } from './focus';
	import { openCompare } from './new-chat';

	// The model that answers now (3.34, 15.1): the button shows only a model that is loaded or loads, never a plan. The
	// model that was loaded last is always at the top, and a star beside the search leaves only the favorites. Choosing a model
	// that is off starts loading it; a missing model says so (3.35). A long list scrolls, the arrows move between the models, and
	// more than SEARCH_FROM models get a search field (8.3.10).
	const SEARCH_FROM = 10;

	// The part that the list stands under, when it is wider than the button.
	let { anchor = null }: { anchor?: HTMLElement | null } = $props();

	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();
	const prefs = usePreferences();

	const memory = $derived(live.metrics?.memory?.total_bytes ?? 0);
	const active = $derived(chat.active);
	const current = $derived(active.id);
	const entry = $derived(live.library?.models.find((model) => model.id === current));
	const percent = $derived(Math.floor(loadFraction(live.models.find((model) => model.id === current)?.status) * 100));
	const choices = $derived.by(() => {
		const models = (live.library?.models ?? []).filter((model) => forChat(model) && (model.available || model.id === current));
		const states = new Map(models.map((model) => [model.id, runtimeStatus(live.models, model.id)]));
		// The one that loads now is the last one that was asked for. Models that were never loaded stand by the time they came.
		const loading = (model: LibraryModel) => Number(states.get(model.id) === 'loading');
		const loaded = (model: LibraryModel) => Number(isLoaded(states.get(model.id) ?? 'unloaded'));
		return [...models].sort(
			(a, b) =>
				loading(b) - loading(a) ||
				(b.last_loaded ?? 0) - (a.last_loaded ?? 0) ||
				loaded(b) - loaded(a) ||
				(b.added_ms ?? 0) - (a.added_ms ?? 0) ||
				a.display_name.localeCompare(b.display_name)
		);
	});
	const starred = $derived(choices.filter((model) => model.favorite));
	// Without favorites there is nothing to choose, so the star is not there and hides nothing.
	const onlyStarred = $derived(prefs.favoritesOnly && starred.length > 0);
	const offered = $derived(onlyStarred ? starred : choices);
	const names = $derived(readAppearance(live.ui?.values.appearance).names);
	const nameOf = (model: LibraryModel) => (names.fullName ? fileNameOf(model.path) : model.display_name);
	const searchable = $derived(choices.length > SEARCH_FROM);
	let query = $state('');
	let search = $state<HTMLInputElement>();
	let list = $state<HTMLElement>();
	// The search finds the name on the screen, the file name and the id; every word must match.
	const found = $derived.by(() => {
		const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
		if (!searchable || words.length === 0) return offered;
		return offered.filter((model) => {
			const text = [model.display_name, fileNameOf(model.path), model.id].join(' ').toLocaleLowerCase();
			return words.every((word) => text.includes(word));
		});
	});
	const groups = $derived(names.vendor ? groupByVendor(found) : [{ vendor: undefined, models: found }]);

	function fitLabel(model: LibraryModel): { text: string; css: string } {
		const metrics = live.metrics?.models[model.id];
		const fit = libraryFit(model, memory, { metrics });
		const speed = speedOf(metrics);
		return { text: speed ? i18n.t('model.fitSpeed', { fit: i18n.t(fitText[fit.fit]), speed: formatNumber(i18n.locale, speed) }) : i18n.t(fitText[fit.fit]), css: fitClass[fit.fit] };
	}

	async function choose(model: LibraryModel) {
		chat.pickerOpen = false;
		if (!model.available || model.missing) {
			chat.error = { kind: 'unavailable', message: model.error ?? '', model: model.id };
			return;
		}
		const state = runtimeStatus(live.models, model.id);
		if (!isLoaded(state) && state !== 'loading') {
			if (!(await actions.load(model))) return;
			toast.say(i18n.t('chat.modelLoadingFor', { model: model.display_name }));
		}
		chat.choose(model.id);
	}

	function go(href: string) {
		chat.pickerOpen = false;
		void goto(href);
	}

	// A new opening starts with an empty search, and without the line about a message that waits.
	$effect(() => {
		if (chat.pickerOpen) return;
		query = '';
		chat.needsModel = false;
	});

	const items = () => [...(list?.querySelectorAll<HTMLElement>('[data-model]') ?? [])];

	// The search field when there is one, else the model of the conversation, in view.
	function openFocus() {
		const chosen = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
		chosen?.scrollIntoView({ block: 'nearest' });
		(search ?? chosen ?? items()[0])?.focus();
	}

	// Up and down move between the models; from the first one, up goes back to the search field.
	function listKey(event: KeyboardEvent) {
		const all = items();
		const at = all.indexOf(document.activeElement as HTMLElement);
		const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : null;
		if (next === null || at < 0) return;
		event.preventDefault();
		if (next < 0) search?.focus();
		else all[Math.min(next, all.length - 1)]?.focus();
	}

	function searchKey(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			items()[0]?.focus();
		} else if (event.key === 'Enter' && !event.isComposing && found[0]) {
			event.preventDefault();
			void choose(found[0]);
		}
	}
</script>

<Popover label={i18n.t('chat.modelMenu')} align="center" {anchor} width={390} bind:open={chat.pickerOpen} onCloseFocus={menuClosed} onOpenFocus={openFocus}>
	{#snippet trigger({ props })}
		<!-- Names of models are English, so the picture is at the left in every language. The words in the middle follow the language. The name is in the middle, and the tags are only in the list.
		     While the model loads, the percent stands where the arrow was, so the name does not move. The color behind it is LoadFill.svelte. -->
		<button {...props} class="model-chip" dir="ltr" {...tip(i18n.t('chat.modelChip'))}>
			<span class={['face', entry && 'known']} aria-hidden="true">
				{#if entry}<VendorMark vendor={vendorOf(entry)} image={makerImage(entry)} custom={userImage(entry)} />{/if}
			</span>
			<span class="chip-label" dir={i18n.dir}>{#if active.state === 'loading'}<span class="sr-only">{i18n.t('chat.chipLoading')}</span>{/if}<bdi>{current ? (entry ? nameOf(entry) : current) : i18n.t(active.state === 'none' ? 'chat.noModel' : 'chat.modelChecking')}</bdi></span>{#if active.state === 'loading'}<span class="chip-part">{percent}%</span>{:else}<Icon name="down" />{/if}
		</button>
	{/snippet}
	{#if chat.needsModel && choices.length > 0}
		<p class="ask" role="status"><Icon name="info" />{i18n.t(chat.needsModel === 'compact' ? 'compact.needsModel' : 'chat.needsModel')}</p>
	{/if}
	{#if choices.length === 0}
		<p class="none">{i18n.t('chat.noModels')}</p>
	{/if}
	{#if searchable || starred.length > 0}
		<div class="tools">
			{#if searchable}
				<div class="find">
					<Icon name="search" />
					<input bind:this={search} bind:value={query} type="search" autocomplete="off" spellcheck="false" placeholder={i18n.t('chat.modelSearch')} aria-label={i18n.t('chat.modelSearch')} onkeydown={searchKey} />
				</div>
			{/if}
			{#if starred.length > 0}
				<button class={['only', 'star-btn', onlyStarred && 'on']} aria-pressed={onlyStarred} aria-label={i18n.t('chat.modelsStarred')} {...tip(i18n.t(onlyStarred ? 'chat.modelsAll' : 'chat.modelsStarred'))} onclick={() => void prefs.setFavoritesOnly(!onlyStarred)}>
					<Icon name="star" />{#if !searchable}<span>{i18n.t('chat.modelsStarred')}</span>{/if}
				</button>
			{/if}
		</div>
		<p class="sr-only" role="status">{query ? i18n.t('chat.modelsFound', { count: found.length }) : ''}</p>
		{#if found.length === 0}<p class="none">{i18n.t('chat.modelsNone')}</p>{/if}
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="list" bind:this={list} onkeydown={listKey}>
	{#each groups as group ((group.vendor?.id ?? '') + group.models[0]?.id)}
	{#if names.vendor}<div class="family" aria-hidden="true"><bdi>{group.vendor?.name ?? i18n.t('library.vendorOther')}</bdi></div>{/if}
	{#each group.models as model (model.id)}
		{@const state = runtimeStatus(live.models, model.id)}
		{@const fit = fitLabel(model)}
		<button class="menu-item" dir="ltr" aria-pressed={model.id === current} data-model={model.id} onclick={() => void choose(model)}>
			<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOf(model)} image={makerImage(model)} custom={userImage(model)} /></span>
			<span
				><span class="line"><span class="nm"><bdi>{nameOf(model)}</bdi></span><ModelTags {model} name={nameOf(model)} quant={names.quant} capabilities={names.capabilities} org={names.org} /></span><span class="line under"
					><span class={['fit-label', fit.css]}><bdi>{fit.text}</bdi></span>{#if model.missing}<span class="pill pill-miss">{i18n.t('model.statusMissing')}</span>{:else if isLoaded(state)}<span class="pill pill-live">{i18n.t('model.statusLoaded')}</span>{:else if state === 'loading'}<span class="pill pill-info">{i18n.t('model.statusLoading')}</span>{/if}</span
				></span
			>
		</button>
	{/each}
	{/each}
	</div>
	<button class="menu-act" onclick={() => ((chat.pickerOpen = false), openCompare(chat))}><Icon name="columns" />{i18n.t('chat.compareFromMenu')}</button>
	{#snippet footer()}
		<LinkButton iconEnd="next" onclick={() => go('#/models')}>{i18n.t('chat.manageModels')}</LinkButton>
		{#if entry}<LinkButton onclick={() => go(`#/models/${encodeURIComponent(entry.id)}`)}>{i18n.t('chat.modelSettings')}</LinkButton>{/if}
	{/snippet}
</Popover>

<style>
	/* The two side columns are equal, so the name is in the middle of the button. */
	.model-chip { display: inline-grid; grid-template-columns: minmax(20px, 1fr) minmax(0, auto) minmax(20px, 1fr); align-items: center; gap: 8px; height: var(--h-m); padding-inline: 10px; border-radius: 999px; --corner: round; border: 1px solid transparent; background: var(--btn); font-size: 13px; transition: background var(--m-fast); }
	.model-chip > :global(svg:last-child) { justify-self: end; }
	.chip-label { display: flex; align-items: center; justify-content: center; gap: 6px; min-width: 0; }
	.model-chip bdi { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.model-chip:hover { background: var(--btn-hover); }
	.model-chip :global(svg.i) { width: 14px; height: 14px; color: var(--text-2); }
	.menu-item { display: grid; grid-template-columns: 30px minmax(0, 1fr); gap: 10px; align-items: center; width: 100%; padding: 8px 10px; border-radius: calc(var(--r-m) - 6px); text-align: start; }
	.menu-item:hover, .menu-item:focus-visible { background: var(--fill-hover); }
	.menu-item[aria-pressed="true"] { background: var(--accent-soft); }
	.menu-item .hex-tile { width: 28px; height: 31px; font-size: 12px; }
	.menu-item .nm { font-weight: 600; font-size: 14px; }
	.menu-item .fit-label { font-weight: 500; }
	.menu-item .line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
	.menu-item .nm { margin-inline-end: 4px; }
	/* The state is in the second row, so the name and all its tags have the whole width. */
	.menu-item .under { justify-content: space-between; gap: 8px; min-height: 20px; }
	.menu-item .pill { height: 20px; padding-inline: 8px; font-size: 12px; }
	.face { display: grid; place-items: center; justify-self: start; }
	.face.known { width: 20px; height: 20px; }
	.face.known :global(.vendor-mark) { width: 100%; height: 100%; }
	.family { margin: 6px 10px 2px; font-size: 12px; font-weight: 600; color: var(--text-2); }
	.menu-act { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: calc(var(--r-m) - 6px); font-size: 13px; text-align: start; color: var(--text); }
	.menu-act:hover, .menu-act:focus-visible { background: var(--fill-hover); }
	.menu-act :global(svg.i) { width: 16px; height: 16px; color: var(--accent); }
	/* It may use a little of the room at the edge, so two digits need no more place than the arrow. */
	.chip-part { justify-self: end; margin-inline-end: -5px; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.ask { display: flex; align-items: flex-start; gap: 8px; margin: 2px 2px 6px; padding: 8px 10px; border-radius: var(--r-s); background: var(--accent-soft); font-size: 13px; line-height: 1.55; max-width: 340px; }
	.ask :global(svg.i) { width: 16px; height: 16px; flex: none; margin-top: 2px; color: var(--accent); }
	.none { margin: 8px 10px; font-size: 13px; color: var(--text-2); line-height: 1.6; }
	/* A long library scrolls inside the panel; the search, the compare row and the links stay in place. */
	.list { max-height: min(420px, max(120px, calc(var(--bits-floating-available-height, 100dvh) - 180px))); overflow-y: auto; scrollbar-gutter: stable; overscroll-behavior: contain; scroll-padding-block: 4px; }
	.tools { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin: 2px 2px 6px; }
	.only { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none; min-width: var(--h-m); height: var(--h-m); padding-inline: 8px; border-radius: var(--r-s); font-size: 13px; color: var(--text-2); }
	.only:hover { background: var(--fill-hover); }
	.only.on { background: var(--accent-soft); color: var(--text); }
	.only :global(svg.i) { width: 16px; height: 16px; }
	.find { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: var(--h-m); padding-inline: 10px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); }
	.find:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
	.find :global(svg.i) { width: 15px; height: 15px; color: var(--text-2); flex: none; }
	.find input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--text); font-size: 14px; outline: none; }
</style>
