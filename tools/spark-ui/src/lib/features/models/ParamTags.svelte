<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import type { ParamsView } from './model-info';

	// The parameter counts of a model as tags: the whole model, what one token uses, and the lookup tables (PLE) by themselves,
	// as they stay on the drive or cost almost nothing while the model writes.
	let { params }: { params: ParamsView } = $props();
	const i18n = useI18n();
</script>

{#if params.total}<span class="tag">{params.moe ? (params.active ? i18n.t('model.moeActive', { total: params.total, active: params.active }) : i18n.t('model.moe', { total: params.total })) : i18n.t('model.dense', { total: params.total })}</span>{/if}
{#if params.ple}<span class="tag ltr" data-ple title={i18n.t('model.pleHint')}>{i18n.t('model.ple', { count: params.ple })}</span>{/if}
