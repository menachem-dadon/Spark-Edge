<script lang="ts">
	import { goto } from '$app/navigation';
	import Button from '$lib/design-system/components/Button.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelsTab } from './model-info';

	interface Props {
		tab: ModelsTab;
		onAdd: () => void;
	}

	let { tab, onAdd }: Props = $props();
	const i18n = useI18n();
	const live = useLive();

	const models = $derived((live.library?.models ?? []).filter((model) => !model.draft_only));
	const size = $derived(models.reduce((sum, model) => sum + (model.missing ? 0 : model.size_bytes), 0));
	const helperId = $derived(live.status?.config?.background_model ?? '');
	const helper = $derived(helperId ? models.find((model) => model.id === helperId) : undefined);
	const active = $derived((live.downloads?.jobs ?? []).filter((job) => job.status !== 'completed' && job.status !== 'failed').length);
	const tabs = $derived([
		{ id: 'library' as const, href: '#/models', label: i18n.t('models.tabLibrary') },
		{ id: 'discover' as const, href: '#/discover', label: i18n.t('models.tabDiscover') },
		{ id: 'downloads' as const, href: '#/discover/downloads', label: i18n.t('models.tabDownloads'), count: active }
	]);

	// Arrow keys move between the tabs, as in a tab list.
	function keydown(event: KeyboardEvent) {
		const keys = i18n.dir === 'rtl' ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowLeft: -1, ArrowRight: 1 };
		const step = keys[event.key as keyof typeof keys];
		if (!step) return;
		event.preventDefault();
		const index = tabs.findIndex((item) => item.id === tab);
		const next = tabs[(index + step + tabs.length) % tabs.length];
		if (!next) return;
		void goto(next.href).then(() => document.getElementById(`models-tab-${next.id}`)?.focus());
	}
</script>

<div class="page-head">
	<div>
		<h1 class="page-title">{i18n.t('screen.models')}</h1>
		<div class="page-sub">
			{i18n.t('models.sub', { count: models.length, size: formatBytes(i18n.locale, size) })}{#if helper}{' · '}{i18n.t('models.subHelper')} <bdi>{helper.display_name}</bdi>{/if}
		</div>
	</div>
	<div class="head-actions">
		<Button icon="folder" onclick={onAdd}>{i18n.t('models.addFromComputer')}</Button>
		<!-- Inside discover and downloads the button would lead to the same screen. -->
		{#if tab === 'library'}<Button variant="primary" icon="download" onclick={() => void goto('#/discover')}>{i18n.t('models.downloadModel')}</Button>{/if}
	</div>
</div>
<div class="tabs-row">
	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div class="seg-tabs" role="tablist" aria-label={i18n.t('models.areas')} tabindex="-1" onkeydown={keydown}>
		{#each tabs as item (item.id)}
			<a id="models-tab-{item.id}" role="tab" href={item.href} aria-selected={item.id === tab} aria-controls="models-panel" tabindex={item.id === tab ? 0 : -1}>
				{item.label}{#if item.count}<span class="count">{item.count}</span>{/if}
			</a>
		{/each}
	</div>
</div>
