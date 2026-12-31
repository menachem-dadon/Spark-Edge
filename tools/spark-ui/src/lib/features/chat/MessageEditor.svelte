<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';

	// Editing a message (3.7, 3.9, 3.11). "Send" makes a new version and a new answer; "Save without sending"
	// changes the message in place. Leaving with changes asks first.
	interface Props {
		text: string;
		// Only a user message can be sent again; an answer is only saved.
		canSend: boolean;
		onSend: (text: string) => void;
		onSave: (text: string) => void;
		onCancel: () => void;
	}

	let { text, canSend, onSend, onSave, onCancel }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const hint = $derived(explain('chat.editHint'));
	const uid = $props.id();
	let value = $state('');
	let field = $state<HTMLTextAreaElement | null>(null);
	let asking = $state(false);
	let keep = $state<HTMLButtonElement | null>(null);

	$effect.pre(() => {
		value = text;
	});

	$effect(() => {
		if (!field) return;
		field.focus();
		field.setSelectionRange(field.value.length, field.value.length);
		grow();
	});

	function grow() {
		if (!field) return;
		field.style.height = 'auto';
		field.style.height = `${Math.min(420, field.scrollHeight + 2)}px`;
	}

	function cancel() {
		if (value !== text) {
			asking = true;
			queueMicrotask(() => keep?.focus());
			return;
		}
		onCancel();
	}

	function key(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancel();
		} else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			if (canSend && value.trim()) onSend(value);
			else onSave(value);
		}
	}

	function keepEditing() {
		asking = false;
		queueMicrotask(() => field?.focus());
	}
</script>

<div class="editor">
	<textarea bind:this={field} bind:value class="field" aria-label={i18n.t('chat.editLabel')} aria-describedby={canSend ? `${uid}-hint` : undefined} oninput={grow} onkeydown={key}></textarea>
	{#if asking}
		<div class="ask" role="group" aria-labelledby="{uid}-ask">
			<Icon name="alert" />
			<div class="grow"><b id="{uid}-ask">{i18n.t('chat.discardTitle')}</b><br />{i18n.t('chat.discardText')}</div>
			<Button size="sm" variant="danger" onclick={onCancel}>{i18n.t('chat.discard')}</Button>
			<Button size="sm" bind:ref={keep} onclick={keepEditing}>{i18n.t('chat.keepEditing')}</Button>
		</div>
	{:else}
		<div class="row">
			{#if canSend}<span class="hint" id="{uid}-hint">{hint.short}<Help name={i18n.t('chat.editSend')} text={hint.help ?? ''} /></span>{/if}
			<Button size="sm" variant="ghost" onclick={cancel}>{i18n.t('common.cancel')}</Button>
			<Button size="sm" onclick={() => onSave(value)}>{i18n.t('chat.editSave')}</Button>
			{#if canSend}<Button size="sm" variant="primary" icon="up" disabled={!value.trim()} onclick={() => onSend(value)}>{i18n.t('chat.editSend')}</Button>{/if}
		</div>
	{/if}
</div>

<style>
	.editor { display: grid; gap: 8px; width: 100%; }
	.field { width: 100%; min-height: 80px; resize: none; padding: 10px 14px; border-radius: var(--r-m); border: 1px solid var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); background: var(--surface); line-height: 1.7; outline: none; }
	.row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
	.hint { flex: 1 1 260px; font-size: 12px; color: var(--text-2); line-height: 1.5; }
	.ask { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: var(--r-s); background: var(--warning-soft); font-size: 13px; line-height: 1.55; }
	.ask > :global(svg.i) { color: var(--warning); }
	.ask .grow { flex: 1; }
</style>
