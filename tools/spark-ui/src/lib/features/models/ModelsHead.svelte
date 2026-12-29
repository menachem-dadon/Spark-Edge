<script lang="ts">
	import { goto } from '$app/navigation';
	import Button from '$lib/design-system/components/Button.svelte';
	import AreaTabs from '$lib/features/shell/AreaTabs.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { findHref, kindInfo, type ModelKind } from './kinds';
	import type { ModelsTab } from './model-info';

	interface Props {
		tab: ModelsTab;
		kind: ModelKind;
		onAdd: () => void;
	}

	let { tab, kind, onAdd }: Props = $props();
	const i18n = useI18n();
	const live = useLive();

	const models = $derived((live.library?.models ?? []).filter((model) => !model.draft_only));
	const dictation = $derived((live.voice?.models ?? []).filter((model) => model.installed));
	const size = $derived(models.reduce((sum, model) => sum + (model.missing ? 0 : model.size_bytes), 0) + dictation.reduce((sum, model) => sum + model.size_bytes, 0));
	const helperId = $derived(live.status?.config?.background_model ?? '');
	const helper = $derived(helperId ? models.find((model) => model.id === helperId) : undefined);
	const active = $derived((live.downloads?.jobs ?? []).filter((job) => job.status !== 'completed' && job.status !== 'failed').length);
	const tabs = $derived([
		{ id: 'library' as const, href: '#/models', label: i18n.t('models.tabLibrary') },
		{ id: 'discover' as const, href: '#/discover', label: i18n.t('models.tabDiscover') },
		{ id: 'downloads' as const, href: '#/discover/downloads', label: i18n.t('models.tabDownloads'), count: active }
	]);
</script>

<div class="page-head">
	<div>
		<h1 class="page-title">{i18n.t('screen.models')}</h1>
		<div class="page-sub">
			{i18n.t('models.sub', { count: models.length + dictation.length, size: formatBytes(i18n.locale, size) })}{#if helper}{' · '}{i18n.t('models.subHelper')} <bdi>{helper.display_name}</bdi>{/if}
		</div>
	</div>
	<!-- A category without files of the library has its own downloads, and no file can be added to it. -->
	{#if tab !== 'library' || kindInfo(kind).holds}
		<div class="head-actions">
			<Button icon="folder" onclick={onAdd}>{i18n.t('models.addFromComputer')}</Button>
			<!-- Inside discover and downloads the button would lead to the same screen. -->
			{#if tab === 'library'}<Button variant="primary" icon="download" onclick={() => void goto(findHref(kind))}>{i18n.t('models.downloadModel')}</Button>{/if}
		</div>
	{/if}
</div>
<AreaTabs area="models" {tabs} current={tab} label={i18n.t('models.areas')} />
