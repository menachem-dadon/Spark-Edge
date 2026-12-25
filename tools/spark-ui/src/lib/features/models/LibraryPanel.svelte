<script lang="ts">
	import { goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { readAppearance } from '$lib/state/appearance';
	import { useLive } from '$lib/state/live.svelte';
	import { localeInfo } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import ModelRow from './ModelRow.svelte';
	import RenameModel from './RenameModel.svelte';
	import { filterModels, inUse, runtimeStatus, sortModels, type LibraryFilter, type LibrarySort } from './model-info';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { groupByVendor } from './vendors';
	import type { IconName } from '$lib/design-system/icons';

	interface Props {
		actions: ModelActions;
		onAdd: () => void;
	}

	let { actions, onAdd }: Props = $props();
	const i18n = useI18n();
	const live = useLive();

	let query = $state('');
	let filter = $state<LibraryFilter>('all');
	let sort = $state<LibrarySort>('recent');
	let view = $state<'list' | 'grid'>('list');
	let renaming = $state<LibraryModel | null>(null);

	const filters: { value: LibraryFilter; label: 'library.filterAll' | 'library.filterFavorites' | 'library.filterLoaded' | 'library.filterVision' | 'library.filterTools'; icon?: IconName }[] = [
		{ value: 'all', label: 'library.filterAll' },
		{ value: 'favorites', label: 'library.filterFavorites', icon: 'star' },
		{ value: 'loaded', label: 'library.filterLoaded' },
		{ value: 'vision', label: 'library.filterVision', icon: 'eye' },
		{ value: 'tools', label: 'library.filterTools', icon: 'tool' }
	];
	const sortOptions = $derived([
		{ value: 'recent' as const, label: i18n.t('library.sortRecent') },
		{ value: 'name' as const, label: i18n.t('library.sortName') },
		{ value: 'size' as const, label: i18n.t('library.sortSize') }
	]);

	const all = $derived((live.library?.models ?? []).filter((model) => !model.draft_only));
	const collator = $derived(new Intl.Collator(localeInfo[i18n.locale].tag, { numeric: true, sensitivity: 'base' }));
	const shown = $derived(sortModels(filterModels(all, filter, query, live.models), sort, collator));
	const names = $derived(readAppearance(live.ui?.values.appearance).names);
	// A loaded model moves to the "Loaded now" area, alone: the list below keeps its order (wave UI-8.4).
	const active = $derived(filter === 'loaded' ? [] : inUse(shown, live.models));
	const rest = $derived(active.length ? shown.filter((model) => !active.includes(model)) : shown);
	// With "group by maker", every maker gets a heading. The groups keep the chosen order.
	const groups = $derived(names.vendor ? groupByVendor(rest) : [{ vendor: undefined, models: rest }]);
	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const helperId = $derived(live.status?.config?.background_model ?? '');
</script>

<div class="toolbar">
	<TextField search placeholder={i18n.t('library.search')} aria-label={i18n.t('library.search')} bind:value={query} />
	{#each filters as item (item.value)}
		<button type="button" class="filter" aria-pressed={filter === item.value} onclick={() => (filter = item.value)}>
			{#if item.icon}<Icon name={item.icon} />{/if}{i18n.t(item.label)}
		</button>
	{/each}
	<div class="end">
		<Select class="sort" options={sortOptions} bind:value={sort} aria-label={i18n.t('library.sort')} />
		<div class="seg" role="group" aria-label={i18n.t('library.view')}>
			<button type="button" aria-pressed={view === 'list'} aria-label={i18n.t('library.viewList')} onclick={() => (view = 'list')}><Icon name="list" /></button>
			<button type="button" aria-pressed={view === 'grid'} aria-label={i18n.t('library.viewGrid')} onclick={() => (view = 'grid')}><Icon name="grid" /></button>
		</div>
	</div>
</div>

{#if !live.library}
	<p class="muted">{i18n.t('library.loading')}</p>
{:else if all.length === 0}
	<div class="empty-lib">
		<Hive rings={2} size={9} gap={2} width={92} height={84} lit={0.4} />
		<h2>{i18n.t('library.emptyTitle')}</h2>
		<p>{i18n.t('library.emptyBody')}</p>
		<div class="inline-actions">
			<Button icon="folder" onclick={onAdd}>{i18n.t('models.addFromComputer')}</Button>
			<Button variant="primary" icon="download" onclick={() => void goto('#/discover')}>{i18n.t('models.downloadModel')}</Button>
		</div>
	</div>
{:else if shown.length === 0}
	<p class="muted">{i18n.t('library.noMatch')}</p>
{:else}
	<div class={view === 'list' ? 'model-list' : 'model-grid'}>
		{#if active.length}
			<h3 class="family loaded-head" data-group="loaded">{i18n.t('library.loadedNow')}<span class="count">{active.length}</span></h3>
			{#each active as model (model.id)}
				<ModelRow
					{model}
					status={runtimeStatus(live.models, model.id)}
					failure={live.models.find((entry) => entry.id === model.id)?.sparkmoe?.failure}
					crashes={live.models.find((entry) => entry.id === model.id)?.sparkmoe?.crashes}
					metrics={live.metrics?.models[model.id]}
					memoryBytes={memory}
					helper={model.id === helperId}
					{view}
					{names}
					{actions}
					onRename={(target) => (renaming = target)}
				/>
			{/each}
			{#if rest.length && !names.vendor}<h3 class="family" data-group="all">{i18n.t('library.allModels')}<span class="count">{rest.length}</span></h3>{/if}
		{/if}
		{#each groups as group ((group.vendor?.id ?? '') + group.models[0]?.id)}
			{#if names.vendor}<h3 class="family" data-group={group.vendor?.id ?? 'other'}><span class="head-mark" aria-hidden="true"><VendorMark vendor={group.vendor} /></span><bdi>{group.vendor?.name ?? i18n.t('library.vendorOther')}</bdi><span class="count">{group.models.length}</span></h3>{/if}
			{#each group.models as model (model.id)}
				<ModelRow
					{model}
					status={runtimeStatus(live.models, model.id)}
					failure={live.models.find((entry) => entry.id === model.id)?.sparkmoe?.failure}
					crashes={live.models.find((entry) => entry.id === model.id)?.sparkmoe?.crashes}
					metrics={live.metrics?.models[model.id]}
					memoryBytes={memory}
					helper={model.id === helperId}
					{view}
					{names}
					{actions}
					onRename={(target) => (renaming = target)}
				/>
			{/each}
		{/each}
	</div>
{/if}

<RenameModel bind:model={renaming} {actions} />

<style>
	.toolbar :global(.search) { width: 280px; }
	.end :global(.sort .field) { height: 32px; min-width: 160px; font-size: 13px; }
	.seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: var(--r-control); background: var(--surface-2); border: 1px solid var(--border); }
	.seg button { height: 30px; padding-inline: 12px; border-radius: 8px; font-size: 13px; color: var(--text-2); display: inline-flex; align-items: center; gap: 6px; transition: background var(--m-fast) var(--ease), color var(--m-fast); }
	.seg button:hover { color: var(--text); }
	.seg button[aria-pressed="true"] { background: var(--surface); color: var(--accent); font-weight: 600; box-shadow: var(--shadow-sm); }
	.family { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; margin: 10px 4px 2px; font-size: 12.5px; font-weight: 600; color: var(--text-2); }
	.family:first-child { margin-block-start: 0; }
	.head-mark { width: 22px; height: 22px; display: grid; place-items: center; }
	.head-mark :global(.vendor-mark) { width: 16px; height: 16px; }
	.family .count { font-size: 11px; font-weight: 600; min-width: 20px; height: 20px; border-radius: 999px; display: inline-grid; place-items: center; padding-inline: 6px; background: var(--surface-2); }
	.model-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
	.empty-lib { display: grid; justify-items: center; gap: 6px; text-align: center; margin-top: 40px; }
	.empty-lib h2 { font: 600 20px/1.3 var(--font-display); margin: 12px 0 0; }
	.empty-lib p { color: var(--text-2); max-width: 460px; margin: 0 0 12px; line-height: 1.75; }
</style>
