<script lang="ts">
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// The versions of a message (3.8): an edit or a new answer adds one next to the old, and the arrows move between them.
	interface Props {
		index: number;
		count: number;
		disabled?: boolean;
		onStep: (step: -1 | 1) => void;
	}

	let { index, count, disabled = false, onStep }: Props = $props();
	const i18n = useI18n();
</script>

<span class="branch" role="group" aria-label={i18n.t('chat.versions')}>
	<IconButton icon="prev" flip label={i18n.t('chat.prevVersion')} disabled={disabled || index <= 0} onclick={() => onStep(-1)} />
	<bdi class="ltr">{index + 1}/{count}</bdi>
	<IconButton icon="next" flip label={i18n.t('chat.nextVersion')} disabled={disabled || index >= count - 1} onclick={() => onStep(1)} />
</span>

<style>
	.branch { display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--text-2); margin-inline-start: 6px; font-variant-numeric: tabular-nums; }
	.branch :global(.icon-btn) { width: 24px; height: 24px; }
	.branch :global(.icon-btn svg.i) { width: 14px; height: 14px; }
</style>
