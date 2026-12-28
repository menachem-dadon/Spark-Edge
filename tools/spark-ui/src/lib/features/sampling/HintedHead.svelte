<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { fold } from '$lib/design-system/motion';
	import { useI18n } from '$lib/state/ui-scope';

	// The head of one setting in a panel: its name, a "?" that opens what it means, the arrow back, the term of the engine on its
	// own line, and where the value comes from. The value itself is at the end of the first line.
	interface Props {
		name: string;
		// The id of the field that the name belongs to.
		field?: string;
		nameId?: string;
		term?: string;
		hint?: string;
		source?: string;
		sourceId?: string;
		// The value differs from the saved one, so the arrow shows.
		changed?: boolean;
		resetLabel?: string;
		onReset?: () => void;
		control?: Snippet;
	}

	let { name, field, nameId, term, hint, source, sourceId, changed = false, resetLabel = '', onReset, control }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	let open = $state(false);
</script>

<div class="head">
	<label class="name" id={nameId} for={field}>{name}</label>
	{#if hint}
		<button type="button" class="ask" aria-label={i18n.t('smp.explain', { name })} aria-expanded={open} aria-controls="{uid}-hint" onclick={() => (open = !open)}><Icon name="help" /></button>
	{/if}
	<span class="space"></span>
	{#if changed && onReset}<IconButton size="sm" class="back" icon="undo" label={resetLabel} onclick={onReset} />{/if}
	{@render control?.()}
</div>
{#if term || source}
	<div class="under">
		{#if term}<bdi class="term" dir="ltr">{term}</bdi>{:else}<span></span>{/if}
		{#if source}<span class={['source', changed && 'mine']} id={sourceId}>{source}</span>{/if}
	</div>
{/if}
{#if hint && open}<p class="hint" id="{uid}-hint" transition:fold>{hint}</p>{/if}

<style>
	.head { display: flex; align-items: center; gap: 4px; min-height: 30px; }
	.name { font-size: 13px; font-weight: 500; color: var(--text); overflow-wrap: anywhere; }
	.space { flex: 1; }
	.ask { flex: none; display: grid; place-items: center; width: 24px; height: 24px; border-radius: var(--r-s); color: var(--text-2); }
	.ask:hover, .ask[aria-expanded="true"] { background: var(--fill); color: var(--text); }
	.ask :global(svg.i) { width: 14px; height: 14px; }
	.head :global(.back) { width: 28px; height: 28px; color: var(--accent); }
	.under { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12px; line-height: 1.5; color: var(--text-2); }
	.term { font-family: var(--font-mono); font-size: 12px; }
	.source.mine { color: var(--accent); font-weight: 600; }
	.hint { margin: 6px 0 2px; padding: 8px 10px; border-radius: var(--r-s); background: var(--surface-2); font-size: 12px; line-height: 1.6; color: var(--text); }
</style>
