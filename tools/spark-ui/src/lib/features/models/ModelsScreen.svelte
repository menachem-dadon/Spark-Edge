<script lang="ts">
	import { untrack } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import { arrive, landAll, leave } from '$lib/design-system/carry';
	import Page from '$lib/design-system/components/Page.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import AddModelDialog from './AddModelDialog.svelte';
	import OpenFileDialog from './OpenFileDialog.svelte';
	import DiscoverPanel from './DiscoverPanel.svelte';
	import DownloadsPanel from './DownloadsPanel.svelte';
	import { kindHref, kindInfo, kindOf, kinds, type ModelKind } from './kinds';
	import { look } from './library-look';
	import { modelOfRoute, partsOfRow } from './model-way';
	import LibraryPanel from './LibraryPanel.svelte';
	import ModelsHead from './ModelsHead.svelte';
	import type { LibrarySort, ModelsTab } from './model-info';

	interface Props {
		tab: ModelsTab;
		// The category of the library that is open.
		kind?: ModelKind;
		// What Discover looks for when it opens.
		find?: string;
	}

	let { tab, kind = 'language', find }: Props = $props();
	const actions = useModelActions();
	const i18n = useI18n();
	const live = useLive();
	let adding = $state(false);
	// The order and the view stay when another category opens, and the search starts again there. All of them come back when the
	// library opens again.
	let searched = untrack(() => kind);
	let query = $state(look.kind === searched ? look.query : '');
	$effect.pre(() => {
		if (kind === searched) return;
		searched = kind;
		query = '';
	});
	let sort = $state<LibrarySort>(look.sort);
	let view = $state(look.view);
	$effect(() => {
		if (tab === 'library') Object.assign(look, { query, sort, view });
	});

	const info = $derived(kindInfo(kind));
	// How many models of each kind are on this computer. An empty category shows no number.
	const options = $derived(
		kinds.map(({ id, label, icon, holds }) => {
			const count = holds ? (live.library?.models ?? []).filter(holds).length : (live.voice?.models ?? []).filter((model) => model.installed).length;
			return { value: id, label: i18n.t(label), icon, count: count || undefined };
		})
	);

	// There is nothing to look for in an empty category. The language models keep the place of the search.
	const searchable = $derived(info.holds && (kind === 'language' || (live.library?.models ?? []).some(info.holds)));

	// The button that was pressed keeps the focus.
	const open = (next: ModelKind) => void goto(kindHref(next), { keepFocus: true });

	// The model that the user opens goes with them to its page, and comes back to its row. The focus comes back to it too.
	beforeNavigate(({ to }) => {
		const id = modelOfRoute(to);
		if (id) leave(id, partsOfRow(id));
		else landAll();
	});
	afterNavigate(({ from }) => {
		const id = modelOfRoute(from);
		if (!id || tab !== 'library') return;
		const parts = partsOfRow(id);
		arrive(id, parts);
		parts.name?.closest('a')?.focus({ preventScroll: true });
	});

	// A model that belongs to another category is shown there, else it would seem that nothing was added.
	function added(models: readonly LibraryModel[]) {
		const others = models.filter((model) => !model.draft_only).map(kindOf);
		if (tab === 'library' && others[0] && !others.includes(kind)) void goto(kindHref(others[0]));
	}
</script>

<!-- The models area: the library by categories, discover and downloads, as tabs of one page. -->
<Page section scrollKey={`${tab} ${kind}`}>
	{#snippet head()}<ModelsHead {tab} {kind} onAdd={() => (adding = true)} />{/snippet}
	<div id="models-panel" role="tabpanel" aria-labelledby="models-tab-{tab}">
		{#if tab === 'library'}
			<div class="kinds">
				<Segmented look="line" label={i18n.t('kind.label')} {options} value={kind} onchange={open} />
				{#if searchable}<TextField search placeholder={i18n.t('library.search')} aria-label={i18n.t('library.search')} bind:value={query} />{/if}
			</div>
			{#if info.holds}
				{#key kind}<LibraryPanel kind={info} {actions} onAdd={() => (adding = true)} bind:query bind:sort bind:view />{/key}
			{:else}
				{#await import('./DictationPanel.svelte') then { default: DictationPanel }}<DictationPanel />{/await}
			{/if}
		{:else if tab === 'discover'}
			<DiscoverPanel {actions} {find} />
		{:else}
			<DownloadsPanel {actions} />
		{/if}
	</div>
</Page>

<AddModelDialog bind:open={adding} {actions} onAdded={added} />
<OpenFileDialog />

<style>
	/* The names of the categories stand on the line that opens the list. */
	.kinds { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; column-gap: 24px; min-height: 45px; margin-top: 8px; border-bottom: 1px solid var(--border); }
	.kinds > :global(.seg) { align-self: flex-end; margin-bottom: -1px; }
	.kinds > :global(.search) { flex: 0 1 280px; margin-bottom: 4px; }
	.kinds > :global(.search .field) { height: var(--h-m); }
</style>
