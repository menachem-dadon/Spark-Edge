<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { shortcutFrom, slashed, usePrompts } from './prompts.svelte';
	import type { Prompt, PromptKind } from './types';

	// A new prompt, or the changes of one from the library.
	interface Props {
		prompt?: Prompt;
		onSaved: (saved: Prompt) => void;
		onCancel: () => void;
	}

	let { prompt, onSaved, onCancel }: Props = $props();
	const prompts = usePrompts();
	const i18n = useI18n();
	const first = untrack(() => prompt);
	let name = $state(first?.name ?? '');
	let shortcut = $state(first?.shortcut ?? '');
	let text = $state(first?.text ?? '');
	let kind = $state<PromptKind>(first?.kind ?? 'writing');
	let problem = $state('');
	let saving = $state(false);
	let form = $state<HTMLFormElement | null>(null);

	$effect(() => form?.querySelector<HTMLElement>('input')?.focus());

	function refuse(message: string, field: 'name' | 'shortcut' | 'text') {
		problem = message;
		form?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus();
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (saving) return;
		problem = '';
		if (!name.trim() || !text.trim()) return refuse(i18n.t('prompts.needs'), name.trim() ? 'text' : 'name');
		const key = shortcutFrom(shortcut, name);
		if (!key) return refuse(i18n.t('prompts.needsKey'), 'shortcut');
		const other = prompts.takenBy(key, first?.id);
		if (other) return refuse(i18n.t('prompts.taken', { key: slashed(key), name: other.name }), 'shortcut');
		const input = { name: name.trim(), shortcut: key, kind, text: text.trim() };
		saving = true;
		try {
			// The revision of the list, so a save after a change in another window works at the second time.
			onSaved(first ? await prompts.save(first.id, input, prompt?.revision ?? first.revision) : await prompts.create(input));
		} catch (reason) {
			if (reason instanceof ApiError && (reason.status === 409 || reason.status === 422)) {
				await prompts.load(true);
				const taken = prompts.takenBy(key, first?.id);
				problem = taken ? i18n.t('prompts.taken', { key: slashed(key), name: taken.name }) : i18n.t('prompts.changed');
			} else {
				problem = i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) });
			}
			await tick();
		} finally {
			saving = false;
		}
	}

	// Esc leaves the form and keeps the library open.
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		onCancel();
	}
</script>

<!-- Esc in any field leaves the form. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="pcard" bind:this={form} onsubmit={(event) => void save(event)} onkeydown={keydown} aria-label={first ? i18n.t('prompts.editOf', { name: first.name }) : i18n.t('prompts.new')}>
	<div class="title">{first ? i18n.t('prompts.editTitle') : i18n.t('prompts.new')}</div>
	<FormField label={i18n.t('prompts.name')}>
		{#snippet children({ id })}<TextField {id} data-field="name" maxlength={80} dir="auto" autocomplete="off" placeholder={i18n.t('prompts.nameExample')} bind:value={name} />{/snippet}
	</FormField>
	<FormField label={i18n.t('prompts.key')}>
		{#snippet children({ id })}<TextField {id} data-field="shortcut" maxlength={32} dir="auto" autocomplete="off" spellcheck="false" placeholder={i18n.t('prompts.keyExample')} bind:value={shortcut} />{/snippet}
	</FormField>
	<FormField label={i18n.t('prompts.text')} hint={i18n.t('prompts.textHint')}>
		{#snippet children({ id, hintId })}<TextArea {id} aria-describedby={hintId} data-field="text" dir="auto" placeholder={i18n.t('prompts.textExample')} bind:value={text} />{/snippet}
	</FormField>
	<FormField label={i18n.t('prompts.kind')}>
		{#snippet children({ id })}
			<Select {id} block bind:value={kind} options={[{ value: 'writing', label: i18n.t('prompts.kind.writing') }, { value: 'code', label: i18n.t('prompts.kind.code') }, { value: 'translate', label: i18n.t('prompts.kind.translate') }]} />
		{/snippet}
	</FormField>
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	<div class="inline-actions">
		<Button type="submit" size="sm" variant="primary" disabled={saving}>{i18n.t('common.save')}</Button>
		<Button size="sm" variant="ghost" onclick={onCancel}>{i18n.t('common.cancel')}</Button>
	</div>
</form>

<style>
	.pcard { display: grid; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--r-m); background: var(--surface); }
	.title { font-weight: 600; font-size: 14px; }
	.problem { margin: 0; font-size: 13px; color: var(--danger); }
</style>
