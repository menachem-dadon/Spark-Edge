<script lang="ts">
	import type { Snippet } from 'svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// The head of one setting in a panel: its name, a "?" with what it means, and the term of the engine on its own line. The value
	// is at the end of the first line. Beside a value that the user changed there is a dot and the arrow back, and their place is
	// kept, so nothing moves when they come and go.
	interface Props {
		name: string;
		// The id of the field that the name belongs to.
		field?: string;
		nameId?: string;
		term?: string;
		hint: string;
		// Where the value comes from. The "?" says it too.
		source: string;
		// The id of the words that describe the field to a screen reader.
		aboutId: string;
		// The value differs from the saved one, so the arrow shows.
		changed: boolean;
		resetLabel: string;
		onReset: () => void;
		control?: Snippet;
	}

	let { name, field, nameId, term, hint, source, aboutId, changed, resetLabel, onReset, control }: Props = $props();
	const i18n = useI18n();
	const about = $derived(`${hint}\n${i18n.t('smp.from', { source })}`);
</script>

<div class="head">
	<label class="name" id={nameId} for={field}>{name}</label>
	<Help {name} text={about} />
	<span class="space"></span>
	<span class={['mine', changed && 'on']}>
		<IconButton size="sm" class="back" icon="undo" label={resetLabel} onclick={onReset} />
		<span class="dot" data-tip={source}></span>
	</span>
	{@render control?.()}
	<span class="sr-only" id={aboutId}>{about}</span>
</div>
{#if term}<div class="under"><bdi class="term" dir="ltr">{term}</bdi></div>{/if}

<style>
	.head { position: relative; display: flex; align-items: center; gap: 4px; min-height: 30px; }
	.name { font-size: 13px; font-weight: 500; color: var(--text); overflow-wrap: anywhere; }
	.space { flex: 1; }
	.mine { flex: none; display: flex; align-items: center; visibility: hidden; opacity: 0; transition: opacity var(--m-fast), visibility var(--m-fast); }
	.mine.on { visibility: visible; opacity: 1; }
	.head :global(.back) { width: 28px; height: 28px; color: var(--accent); }
	/* The dot is small, and the place that shows its words is larger. */
	.dot { display: grid; place-items: center; width: 14px; height: 24px; }
	.dot::before { content: ''; width: 6px; height: 6px; border-radius: 50%; --corner: round; background: var(--accent); }
	.under { line-height: 1.5; font-size: 12px; color: var(--text-2); }
	.term { font-family: var(--font-mono); }
</style>
