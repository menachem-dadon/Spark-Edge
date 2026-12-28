<script lang="ts">
	import type { LibraryModel } from '$lib/api/types';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { tip } from '$lib/design-system/tip';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { capabilitiesOf } from './model-info';
	import { nameTags } from './model-names';

	// The small tags after a model name: the quantization, what the model can do and who published the file. Each kind has a
	// soft color of its own, and the meaning of an icon is in its hint.
	interface Props {
		model: LibraryModel;
		name: string;
		quant?: boolean;
		capabilities?: boolean;
		org?: boolean;
	}

	let { model, name, quant = false, capabilities = false, org = false }: Props = $props();
	const i18n = useI18n();
	const tags = $derived(nameTags(model, name));
	const can = $derived(capabilitiesOf(model));
	const icons = $derived(
		(
			[
				{ kind: 'reasoning', icon: 'brain', label: 'model.capReasoning' },
				{ kind: 'vision', icon: 'eye', label: 'model.capVision' },
				{ kind: 'tools', icon: 'tool', label: 'model.capTools' }
			] satisfies { kind: 'reasoning' | 'vision' | 'tools'; icon: IconName; label: MessageKey }[]
		).filter((item) => can[item.kind])
	);
</script>

{#if quant && tags.quant}<span class="mtag quant" {...tip(i18n.t('model.tagQuant'))}>{tags.quant}</span>{/if}
{#if capabilities}
	{#each icons as item (item.kind)}<span class={['mtag', 'pic', item.kind]} role="img" aria-label={i18n.t(item.label)} data-tip={i18n.t(item.label)}><Icon name={item.icon} /></span>{/each}
	{#if can.mtp}<span class="mtag mtp" {...tip(i18n.t('model.tagMtp'))}>{i18n.t('model.capMtp')}</span>{/if}
{/if}
{#if org && tags.org}<span class="mtag org">{tags.org}</span>{/if}

<style>
	.mtag { display: inline-flex; align-items: center; flex: none; height: 20px; padding-inline: 6px; border-radius: var(--r-s); font: 600 12px/1 var(--font); white-space: nowrap; background: var(--surface-2); color: var(--text-2); }
	.pic { padding-inline: 4px; }
	.pic :global(svg.i) { width: 13px; height: 13px; color: inherit; }
	.quant { background: var(--accent-soft); color: var(--accent); }
	.reasoning { background: var(--brand-soft); color: var(--brand); }
	.vision { background: var(--success-soft); color: var(--success); }
	.tools { background: var(--warning-soft); color: var(--warning); }
	.mtp { background: var(--rose-soft); color: var(--rose); }
</style>
