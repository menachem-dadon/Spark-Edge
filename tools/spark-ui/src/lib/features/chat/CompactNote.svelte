<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { stretching } from '$lib/design-system/stretching.svelte';
	import { formatTokens } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { useCompact } from './compact-actions';
	import { activityText } from './compaction';
	import Markdown from './Markdown.svelte';
	import type { Compaction } from './types';

	// The moment that a conversation was summarized, as one line that opens. The messages above it stay to read, and the model
	// reads the summary in place of the old ones.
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
	let more = $state<HTMLElement | null>(null);
	const tokens = (value: number) => formatTokens(i18n.locale, value);
	const tools = $derived(activityText(compact.tools ?? []).split('\n').slice(1).join('\n'));

	// The summary is built at the first opening, and stays while the note folds.
	let built = $state(false);
	function toggle() {
		built = true;
		open = !open;
	}
	stretching(() => more, () => open, () => open && more?.scrollIntoView({ block: 'nearest' }));
</script>

<div class="compact-note" role="note" data-compact={message} data-card>
	<button class="head" aria-expanded={open} aria-controls="{uid}-more" onclick={toggle}>
		<Icon name="layers" /><b>{i18n.t('compact.title')}</b>
		{#if compact.before !== undefined && compact.after !== undefined}
			<span class="tokens" aria-hidden="true"><bdi>{tokens(compact.before)}</bdi><Icon name="next" flip /><bdi>{tokens(compact.after)}</bdi>{i18n.t('compact.tokens')}</span>
			<span class="sr-only">{i18n.t('compact.range', { before: tokens(compact.before), after: tokens(compact.after) })}</span>
		{/if}
		<Icon name="down" />
	</button>
	<div class="more" id="{uid}-more" hidden={!open} bind:this={more}>
		{#if built}
			<p>{i18n.t(!active ? 'compact.old' : kept ? 'compact.noteKept' : 'compact.note')}</p>
			<div class="compact-sum">
				<Markdown text={compact.summary} fold={false} />
				{#if tools}<div class="tools"><b>{i18n.t('compact.toolsUsed')}</b><pre dir="ltr">{tools}</pre></div>{/if}
			</div>
			{#if active}
				<div class="acts">
					<LinkButton disabled={busy} onclick={() => void actions.again(message)}>{i18n.t('compact.again')}</LinkButton>
					<LinkButton disabled={busy} onclick={() => actions.undo(message)}>{i18n.t('compact.undo')}</LinkButton>
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.compact-note { --card: var(--inner); --edge: 1px solid transparent; border-radius: var(--r-s); font-size: 13px; line-height: 1.65; color: var(--text-2); }
	.head { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 14px; border-radius: var(--r-s); text-align: start; color: inherit; }
	.head:hover { background: var(--fill-hover); }
	.head :global(svg.i) { flex: none; width: 16px; height: 16px; }
	.head > :global(svg.i:first-child) { color: var(--accent); }
	.head > :global(svg.i:last-child) { margin-inline-start: auto; transition: rotate var(--m-fast) var(--ease); }
	.head[aria-expanded="true"] > :global(svg.i:last-child) { rotate: 180deg; }
	.tokens { display: inline-flex; align-items: center; gap: 5px; font-variant-numeric: tabular-nums; }
	.tokens :global(svg.i) { width: 13px; height: 13px; }
	.more { padding: 2px 14px 12px; }
	.more > p { margin: 0; }
	b { color: var(--text); font-weight: 600; }
	.acts { display: flex; flex-wrap: wrap; gap: 0 14px; margin-top: 8px; }
	.compact-sum { margin-top: 8px; padding: 10px 12px; border-radius: var(--r-s); background: var(--layer); color: var(--text); overflow-wrap: anywhere; }
	.tools { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line-soft); }
	.tools pre { margin: 4px 0; font-family: var(--font-mono); font-size: 12px; line-height: 1.6; white-space: pre-wrap; color: var(--text-2); }
</style>
