<script lang="ts">
	import { useModelActions } from './actions.svelte';
	import AddModelSheet from './AddModelSheet.svelte';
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
<section class="page">
	<div class="page-inner">
		<ModelsHead {tab} onAdd={() => (adding = true)} />
		<div id="models-panel" role="tabpanel" aria-labelledby="models-tab-{tab}">
			{#if tab === 'library'}
				<LibraryPanel {actions} onAdd={() => (adding = true)} />
			{:else if tab === 'discover'}
				<DiscoverPanel {actions} />
			{:else}
				<DownloadsPanel {actions} />
			{/if}
		</div>
	</div>
</section>

<AddModelSheet bind:open={adding} {actions} />
