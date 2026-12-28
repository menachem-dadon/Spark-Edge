<script lang="ts">
	import { tip } from '$lib/design-system/tip';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ParamsView } from './model-info';

	// The parameter counts of a model as tags: the whole model, what one token uses, and the lookup tables (PLE) by themselves,
	// as they stay on the drive or cost almost nothing while the model writes.
	let { params }: { params: ParamsView } = $props();
	const i18n = useI18n();
</script>

{#if params.total}
	{#if params.moe}
		<span class="tag ltr" {...tip(i18n.t('model.moeHint'))}>{i18n.t('model.moe', { total: params.total })}</span>
		{#if params.active}<span class="tag" {...tip(i18n.t('model.activeHint'))}>{i18n.t('model.moeActive', { active: params.active })}</span>{/if}
	{:else}
		<span class="tag">{i18n.t('model.dense', { total: params.total })}</span>
	{/if}
{/if}
{#if params.ple}<span class="tag ltr" data-ple {...tip(i18n.t('model.pleHint'))}>{i18n.t('model.ple', { count: params.ple })}</span>{/if}
