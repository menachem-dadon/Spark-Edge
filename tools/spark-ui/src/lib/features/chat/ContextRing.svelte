<script lang="ts">
	import { formatNumber } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';

	// How much of the context of the model the conversation takes: a ring that fills, always in the same place of the message
	// box. The numbers are in its hint.
	interface Props {
		used: number;
		total: number;
	}

	let { used, total }: Props = $props();
	const i18n = useI18n();
	const share = $derived(total > 0 ? Math.min(1, used / total) : 0);
	const full = $derived(share > 0.85);
	const format = (value: number) => (value >= 1000 ? `${formatNumber(i18n.locale, value / 1000)}K` : String(value));
	const text = $derived(
		total > 0
			? i18n.t(full ? 'chat.contextFull' : 'chat.contextUsed', { used: format(used), total: format(total), percent: Math.round(share * 100) })
			: i18n.t('chat.contextUnknown')
	);
</script>

<span class={['context-ring', full && 'full']} role="img" aria-label={text} title={text} data-share={Math.round(share * 100)}>
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<circle cx="12" cy="12" r="8.5" />
		{#if share > 0}<circle class="part" cx="12" cy="12" r="8.5" pathLength="100" stroke-dasharray="{Math.max(2, share * 100)} 100" />{/if}
	</svg>
</span>

<style>
	.context-ring { width: 34px; height: 34px; display: grid; place-items: center; flex: none; border-radius: 9px; }
	svg { width: 22px; height: 22px; fill: none; stroke: var(--surface-3); stroke-width: 3; rotate: -90deg; }
	.part { stroke: var(--accent); stroke-linecap: round; transition: stroke-dasharray .3s linear; }
	.full .part { stroke: var(--warning); }
	@media (forced-colors: active) {
		svg { stroke: GrayText; }
		.part { stroke: Highlight; }
	}
</style>
