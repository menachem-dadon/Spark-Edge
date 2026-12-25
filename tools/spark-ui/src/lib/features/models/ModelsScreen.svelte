<script lang="ts">
	import Page from '$lib/design-system/components/Page.svelte';
	import { useModelActions } from './actions.svelte';
	import AddModelDialog from './AddModelDialog.svelte';
	import OpenFileDialog from './OpenFileDialog.svelte';
	import DiscoverPanel from './DiscoverPanel.svelte';
	import DownloadsPanel from './DownloadsPanel.svelte';
	import LibraryPanel from './LibraryPanel.svelte';
	import ModelsHead from './ModelsHead.svelte';
	import type { ModelsTab } from './model-info';

	interface Props {
		tab: ModelsTab;
	}

	let { tab }: Props = $props();
	const actions = useModelActions();
	let adding = $state(false);
</script>

<!-- The models area: the library, discover and downloads, as tabs of one page. -->
<Page section scrollKey={tab}>
	{#snippet head()}<ModelsHead {tab} onAdd={() => (adding = true)} />{/snippet}
	<div id="models-panel" role="tabpanel" aria-labelledby="models-tab-{tab}">
		{#if tab === 'library'}
			<LibraryPanel {actions} onAdd={() => (adding = true)} />
		{:else if tab === 'discover'}
			<DiscoverPanel {actions} />
		{:else}
			<DownloadsPanel {actions} />
		{/if}
	</div>
</Page>

<AddModelDialog bind:open={adding} {actions} />
<OpenFileDialog />
