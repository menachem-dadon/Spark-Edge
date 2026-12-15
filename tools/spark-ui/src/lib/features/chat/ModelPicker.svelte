<script lang="ts">
	import { goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { initialOf, isLoaded, libraryFit, runtimeStatus, speedOf, type Fit } from '$lib/features/models/model-info';
	import { fileNameOf, groupByFamily, nameTags } from '$lib/features/models/model-names';
	import { readAppearance } from '$lib/state/appearance';
	import { formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// The model of the conversation (3.34, 15.1): loaded models first, then favorites, then the rest of the library.
	// Choosing a model that is off starts loading it; a missing model says so (3.35).
	interface Props {
		large?: boolean;
	}

	let { large = false }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();

	const memory = $derived(live.metrics?.memory?.total_bytes ?? 0);
	const current = $derived(chat.model);
	const entry = $derived(live.library?.models.find((model) => model.id === current));
	const status = $derived(current ? runtimeStatus(live.models, current) : 'unloaded');
	const choices = $derived.by(() => {
		const models = (live.library?.models ?? []).filter((model) => !model.draft_only && (model.available || model.id === current));
		const rank = (model: LibraryModel) => (isLoaded(runtimeStatus(live.models, model.id)) ? 0 : runtimeStatus(live.models, model.id) === 'loading' ? 1 : model.favorite ? 2 : 3);
		return [...models].sort((a, b) => rank(a) - rank(b) || a.display_name.localeCompare(b.display_name));
	});
	const names = $derived(readAppearance(live.ui?.values.appearance).names);
	const groups = $derived(names.family ? groupByFamily(choices) : [{ family: '', models: choices }]);
	const nameOf = (model: LibraryModel) => (names.fullName ? fileNameOf(model.path) : model.display_name);
	// On the button: the quantization, and MTP when the model guesses ahead (speculative decoding).
	const chipTags = $derived.by(() => {
		if (!entry || !names.quantOnPicker) return [];
		const tags = nameTags(entry, nameOf(entry));
		return [tags.quant, tags.speculative ? 'MTP' : ''].filter(Boolean);
	});
	const fitText: Record<Fit, 'model.fitOk' | 'model.fitTight' | 'model.fitSsd' | 'model.fitSlow'> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };

	function fitLabel(model: LibraryModel): { text: string; css: string } {
		const fit = libraryFit(model, memory);
		const speed = speedOf(live.metrics?.models[model.id]);
		return { text: speed ? i18n.t('model.fitSpeed', { fit: i18n.t(fitText[fit.fit]), speed: formatNumber(i18n.locale, speed) }) : i18n.t(fitText[fit.fit]), css: fitClass[fit.fit] };
	}

	async function choose(model: LibraryModel) {
		chat.pickerOpen = false;
		if (!model.available || model.missing) {
			chat.error = { kind: 'unavailable', message: model.error ?? '', model: model.id };
			return;
		}
		await chat.setModel(model.id);
		const state = runtimeStatus(live.models, model.id);
		if (!isLoaded(state) && state !== 'loading' && (await actions.load(model))) toast.show(i18n.t('chat.modelLoadingFor', { model: model.display_name }));
	}

	function go(href: string) {
		chat.pickerOpen = false;
		void goto(href);
	}
</script>

<Popover label={i18n.t('chat.modelMenu')} bind:open={chat.pickerOpen}>
	{#snippet trigger({ props })}
		<button {...props} class={['model-chip', large && 'lg']} title={i18n.t('chat.modelChip')}>
			{#if current}<span class={['live-dot', isLoaded(status) ? '' : status === 'loading' ? 'busy' : 'off']}></span>{/if}
			<bdi>{entry ? nameOf(entry) : current || i18n.t('chat.noModel')}</bdi>{#each chipTags as tag (tag)}<span class="chip-tag">{tag}</span>{/each}<Icon name="down" />
		</button>
	{/snippet}
	{#if choices.length === 0}
		<p class="none">{i18n.t('chat.noModels')}</p>
	{/if}
	{#each groups as group (group.family + group.models[0]?.id)}
	{#if group.family && group.models.length > 1}<div class="family" aria-hidden="true"><bdi>{group.family}</bdi></div>{/if}
	{#each group.models as model (model.id)}
		{@const state = runtimeStatus(live.models, model.id)}
		{@const fit = fitLabel(model)}
		{@const tags = nameTags(model, nameOf(model))}
		<button class="menu-item" aria-pressed={model.id === current} data-model={model.id} onclick={() => void choose(model)}>
			<span class={['hex-tile', isLoaded(state) && 'live']} aria-hidden="true">{initialOf(model.display_name)}</span>
			<span
				><span class="nm"><bdi>{nameOf(model)}</bdi></span>{#if names.quant && tags.quant}<span class="tag-in">{tags.quant}</span>{/if}{#if names.org && tags.org}<span class="tag-in">{tags.org}</span>{/if}<br /><span class={['fit-label', fit.css]}>{fit.text}</span></span
			>
			{#if model.missing}
				<span class="pill pill-miss">{i18n.t('model.statusMissing')}</span>
			{:else if isLoaded(state)}
				<span class="pill pill-live">{i18n.t('model.statusLoaded')}</span>
			{:else if state === 'loading'}
				<span class="pill pill-info">{i18n.t('model.statusLoading')}</span>
			{:else}
				<span class="pill pill-off">{i18n.t('model.statusOff')}</span>
			{/if}
		</button>
	{/each}
	{/each}
	<button class="menu-act" onclick={() => toast.show(i18n.t('cmd.soonToast', { name: i18n.t('chat.compare'), wave: 'UI-11' }))}
		><Icon name="columns" />{i18n.t('chat.compareFromMenu')}<span class="soon">{i18n.t('chat.soon')}</span></button
	>
	{#snippet footer()}
		<LinkButton iconEnd="next" onclick={() => go('#/models')}>{i18n.t('chat.manageModels')}</LinkButton>
		{#if entry}<LinkButton onclick={() => go(`#/models/${encodeURIComponent(entry.id)}`)}>{i18n.t('chat.modelSettings')}</LinkButton>{/if}
	{/snippet}
</Popover>

<style>
	.model-chip { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding-inline: 10px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--layer); font-size: 13px; max-width: 280px; transition: background var(--m-fast); }
	.model-chip bdi { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.model-chip:hover { background: var(--surface-2); }
	.model-chip :global(svg.i) { width: 14px; height: 14px; color: var(--text-2); }
	.model-chip.lg { height: 40px; padding-inline: 14px 12px; font-size: 14px; }
	.menu-item { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; width: 100%; padding: 8px 10px; border-radius: 9px; text-align: start; }
	.menu-item:hover, .menu-item:focus-visible { background: var(--fill-hover); }
	.menu-item[aria-pressed="true"] { background: var(--accent-soft); }
	.menu-item .hex-tile { width: 28px; height: 31px; font-size: 12px; }
	.menu-item .nm { font-weight: 600; font-size: 13.5px; }
	.menu-item .fit-label { font-weight: 500; }
	.tag-in, .chip-tag { margin-inline-start: 6px; font: 500 11px/1 var(--font-mono); color: var(--text-2); direction: ltr; }
	.chip-tag { margin-inline-start: 0; flex: none; }
	.family { margin: 6px 10px 2px; font-size: 11.5px; font-weight: 600; color: var(--text-2); }
	.menu-act { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 9px; font-size: 13px; text-align: start; color: var(--text); }
	.menu-act:hover, .menu-act:focus-visible { background: var(--fill-hover); }
	.menu-act :global(svg.i) { width: 16px; height: 16px; color: var(--accent); }
	.soon { margin-inline-start: auto; font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 1px 8px; }
	.none { margin: 8px 10px; font-size: 13px; color: var(--text-2); line-height: 1.6; }
</style>
