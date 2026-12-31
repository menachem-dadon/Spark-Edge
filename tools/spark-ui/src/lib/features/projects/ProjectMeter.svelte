<script lang="ts">
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import { formatTokens } from '$lib/format';
	import { translateParts, type MessageKey } from '$lib/i18n';
	import '$lib/i18n/messages/he-help';
	import { useExplain, useI18n, useLevel } from '$lib/state/ui-scope';
	import type { ProjectSize } from './projects.svelte';

	// How much of the context the instructions and files of a project take in each of its conversations.
	interface Props {
		size: ProjectSize;
		// 0: no model is loaded, so the room is not known.
		contextSize: number;
	}

	let { size, contextSize }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const cache = $derived(explain('project.meterCache'));
	const level = useLevel();
	const share = $derived(contextSize > 0 ? size.total / contextSize : 0);
	// An answer needs room of its own.
	const full = $derived(share > 0.95);
	const half = $derived(share > 0.5);
	const line = $derived.by((): { key: MessageKey; params: Record<string, string | number> } => {
		const used = formatTokens(i18n.locale, size.total);
		if (contextSize <= 0) return { key: 'project.meterAlone', params: { used } };
		if (!level.atLeast('advanced')) return { key: size.exact ? 'project.meterShare' : 'project.meterShareAbout', params: { percent: Math.max(1, Math.round(share * 100)) } };
		return { key: size.exact ? 'project.meter' : 'project.meterAbout', params: { used, total: formatTokens(i18n.locale, contextSize) } };
	});
</script>

<div class="ctx-meter" data-meter>
	<div>{#each translateParts(i18n.locale, line.key, line.params) as part, index (index)}{#if part.param === 'used' || part.param === 'percent'}<b>{part.text}</b>{:else}{part.text}{/if}{/each}{#if size.files > 0}{' '}<Help name={i18n.t('project.files')} text={cache.help ?? ''} />{/if}</div>
	{#if contextSize > 0}<div class={['meter', half && 'warn']} aria-hidden="true"><Fill value={share} /></div>{/if}
	{#if half}<div class="more" role="status">{i18n.t(full ? 'project.meterFull' : 'project.meterHalf')}</div>{/if}
	{#if size.files > 0 && cache.short}<div>{cache.short}</div>{/if}
</div>

<style>
	.ctx-meter { display: grid; gap: 6px; margin-top: 12px; font-size: 13px; color: var(--text-2); }
	b { color: var(--text); font-weight: 600; }
	.more { color: var(--warning); }
</style>
