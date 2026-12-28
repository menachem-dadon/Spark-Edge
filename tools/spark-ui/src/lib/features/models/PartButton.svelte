<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import { partKind } from './model-info';

	// Downloads the file that lets a model see or hear (15.22), for a model that is here without it.
	interface Props {
		model: LibraryModel;
		// The button next to the abilities in the list of models.
		small?: boolean;
		describedby?: string;
	}

	let { model, small = false, describedby }: Props = $props();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();
	const job = $derived(live.downloads?.jobs.find((item) => item.part_of === model.path && item.status !== 'completed'));
	const kind = $derived(partKind(model.part));
	const label = $derived(i18n.t(`model.add.${kind}Size`, { size: formatBytes(i18n.locale, model.part?.size_bytes ?? 0) }));
	const busy = $derived(i18n.t(`model.add.${kind}Busy`));

	async function add() {
		if (job) return void goto('#/discover/downloads');
		try {
			live.apply('downloads', await api.addPart(model.id));
			toast.show(i18n.t(`model.add.${kind}Started`, { model: model.display_name }), { action: { label: i18n.t('model.toDownloads'), run: () => void goto('#/discover/downloads') } });
		} catch (reason) {
			actions.error(reason);
		}
	}
</script>

{#if small}
	<button type="button" class="add" data-tip={job ? busy : label} aria-label={job ? busy : label} onclick={() => void add()}>
		{#if job}<Icon name="download" />{:else}
			{#if kind !== 'audio'}<Icon name="eye" />{/if}
			{#if kind !== 'vision'}<Icon name="mic" />{/if}
			<span class="plus" aria-hidden="true">+</span>
		{/if}
	</button>
{:else}
	<Button size="sm" icon="download" aria-describedby={describedby} onclick={() => void add()}>{job ? busy : label}</Button>
{/if}

<style>
	.add { position: relative; min-width: 28px; height: 28px; padding-inline: 5px; border-radius: var(--r-s); display: inline-flex; align-items: center; justify-content: center; gap: 3px; color: var(--accent); border: 1px dashed var(--accent); }
	.add:hover { background: var(--accent-soft); }
	.add :global(svg.i) { width: 15px; height: 15px; }
	.plus { position: absolute; inset-block-start: 1px; inset-inline-end: 2px; font-size: 12px; font-weight: 700; line-height: 1; }
</style>
