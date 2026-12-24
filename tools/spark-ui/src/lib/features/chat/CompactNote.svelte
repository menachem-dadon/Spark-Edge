<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useCompact } from './compact-actions';
	import { activityText } from './compaction';
	import Markdown from './Markdown.svelte';
	import type { Compaction } from './types';

	// The moment that a conversation was summarized. The messages above it stay to read, and the model reads the summary in place
	// of the old ones.
	interface Props {
		compact: Compaction;
		// The message that has the summary.
		message: string;
		// The model reads this summary. An older one is part of the newer.
		active: boolean;
		busy: boolean;
		// The last messages before this place stayed word for word.
		kept: boolean;
	}

	let { compact, message, active, busy, kept }: Props = $props();
	const i18n = useI18n();
	const actions = useCompact();
	const uid = $props.id();
	let open = $state(false);
	let summary = $state<HTMLElement | null>(null);
	const tools = $derived(activityText(compact.tools ?? []).split('\n').slice(1).join('\n'));

	$effect(() => {
		if (open) summary?.scrollIntoView({ block: 'nearest' });
	});
</script>

<div class="compact-note" role="note" data-compact={message}>
	<Icon name="layers" />
	<div class="grow">
		<b>{i18n.t('compact.title')}</b> {i18n.t(!active ? 'compact.old' : kept ? 'compact.noteKept' : 'compact.note')}
		<span class="acts">
			<LinkButton aria-expanded={open} aria-controls="{uid}-sum" onclick={() => (open = !open)}>{i18n.t(open ? 'compact.hide' : 'compact.show')}</LinkButton>
			{#if active}
				<LinkButton disabled={busy} onclick={() => void actions.again(message)}>{i18n.t('compact.again')}</LinkButton>
				<LinkButton disabled={busy} onclick={() => actions.undo(message)}>{i18n.t('compact.undo')}</LinkButton>
			{/if}
		</span>
		<div class="compact-sum" id="{uid}-sum" hidden={!open} bind:this={summary}>
			{#if open}
				<Markdown text={compact.summary} fold={false} />
				{#if tools}<div class="tools"><b>{i18n.t('compact.toolsUsed')}</b><pre dir="ltr">{tools}</pre></div>{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.compact-note { display: flex; gap: 10px; padding: 12px 14px; border: 1px dashed var(--border); border-radius: 12px; font-size: 13px; line-height: 1.65; color: var(--text-2); }
	.compact-note > :global(svg.i) { flex: none; margin-top: 3px; color: var(--accent); }
	.grow { flex: 1; min-width: 0; }
	b { color: var(--text); font-weight: 600; }
	.acts { display: inline-flex; flex-wrap: wrap; gap: 0 12px; margin-inline-start: 6px; }
	.compact-sum { margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: var(--layer); color: var(--text); overflow-wrap: anywhere; }
	.tools { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
	.tools pre { margin: 4px 0; font-family: var(--font-mono); font-size: 12px; line-height: 1.6; white-space: pre-wrap; color: var(--text-2); }
</style>
