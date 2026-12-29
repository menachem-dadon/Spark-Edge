<script lang="ts">
	import { goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import Page from '$lib/design-system/components/Page.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import AddModelDialog from './AddModelDialog.svelte';
	import OpenFileDialog from './OpenFileDialog.svelte';
	import DiscoverPanel from './DiscoverPanel.svelte';
	import DownloadsPanel from './DownloadsPanel.svelte';
	import { kindHref, kindInfo, kindOf, kinds, type ModelKind } from './kinds';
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
	// They stay when another category opens.
	let sort = $state<LibrarySort>('recent');
	let view = $state<'list' | 'grid'>('list');

	const info = $derived(kindInfo(kind));
	// How many models of each kind are on this computer. An empty category shows no number.
	const options = $derived(
		kinds.map(({ id, label, icon, holds }) => {
			const count = holds ? (live.library?.models ?? []).filter(holds).length : (live.voice?.models ?? []).filter((model) => model.installed).length;
			return { value: id, label: i18n.t(label), icon, count: count || undefined };
		})
	);

	// The button that was pressed keeps the focus.
	const open = (next: ModelKind) => void goto(kindHref(next), { keepFocus: true });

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
			<div class="kinds"><Segmented label={i18n.t('kind.label')} {options} value={kind} onchange={open} /></div>
			{#if info.holds}
				{#key kind}<LibraryPanel kind={info} {actions} onAdd={() => (adding = true)} bind:sort bind:view />{/key}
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
	.kinds { margin-top: 16px; }
</style>
