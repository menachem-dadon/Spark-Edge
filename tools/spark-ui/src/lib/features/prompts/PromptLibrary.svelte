<script lang="ts">
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { translateParts } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import PromptCard from './PromptCard.svelte';
	import PromptForm from './PromptForm.svelte';
	import { filterPrompts, slashed, usePrompts, type PromptFilter } from './prompts.svelte';
	import PromptText from './PromptText.svelte';
	import type { Prompt } from './types';

	// The prompt library: texts for requests that come again, to find, to use, to write and to change.
	interface Props {
		open: boolean;
		// The text goes to the message box, and the library closes.
		onUse: (text: string) => void;
		onCloseFocus: () => boolean;
	}

	let { open = $bindable(), onUse, onCloseFocus }: Props = $props();
	const prompts = usePrompts();
	const i18n = useI18n();
	const toast = useToast();
	let query = $state('');
	let filter = $state<PromptFilter>('all');
	// The prompt that is edited, or "new" for the form of a new one.
	let editing = $state('');
	let search = $state<HTMLInputElement | null>(null);
	// The prompt that is edited stays in the list, so its form does not close while the filter changes.
	const shown = $derived.by(() => {
		const found = new Set(filterPrompts(prompts.list, filter, query));
		return prompts.list.filter((prompt) => found.has(prompt) || prompt.id === editing);
	});

	$effect(() => {
		if (!open) return;
		void prompts.live.prompts;
		void prompts.load();
	});
	$effect.pre(() => {
		if (!open) return;
		query = '';
		filter = 'all';
		editing = '';
	});

	async function saved(prompt: Prompt) {
		const added = editing === 'new';
		editing = '';
		// A new prompt shows also when the list was filtered to another kind.
		if (added && !filterPrompts([prompt], filter, query).length) {
			filter = 'all';
			query = '';
		}
		toast.show(i18n.t('prompts.saved', { key: slashed(prompt.shortcut) }));
		await focusAfter(added ? '' : prompt.id);
	}

	async function focusAfter(id: string) {
		await tick();
		document.querySelector<HTMLElement>(id && id !== 'new' ? `[data-prompt="${CSS.escape(id)}"] [data-edit]` : '[data-new-prompt]')?.focus();
	}

	function cancel() {
		const from = editing;
		editing = '';
		void focusAfter(from);
	}

	function failed(reason: unknown) {
		toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
	}

	async function remove(prompt: Prompt) {
		try {
			await prompts.remove(prompt);
		} catch (reason) {
			failed(reason);
			return;
		}
		toast.show(i18n.t('prompts.removed', { name: prompt.name }), { undo: () => void prompts.restore(prompt).catch(failed) });
		search?.focus();
	}
</script>

<Sheet bind:open title={i18n.t('chat.prompts')} {onCloseFocus}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="book" /></span>{/snippet}
	<div class="callout info">
		<Icon name="info" />
		<div>{#each translateParts(i18n.locale, 'prompts.about', { key: '/', example: i18n.t('prompts.variable') }) as part, index (index)}{#if part.param === 'key'}<kbd>{part.text}</kbd>{:else if part.param}<PromptText text={part.text} />{:else}{part.text}{/if}{/each}</div>
	</div>
	<TextField search placeholder={i18n.t('prompts.search')} aria-label={i18n.t('prompts.search')} bind:value={query} bind:ref={search} />
	<Segmented
		size="sm"
		label={i18n.t('prompts.filter')}
		options={[
			{ value: 'all', label: i18n.t('palette.all') },
			{ value: 'mine', label: i18n.t('prompts.mine') },
			{ value: 'writing', label: i18n.t('prompts.kind.writing') },
			{ value: 'code', label: i18n.t('prompts.kind.code') },
			{ value: 'translate', label: i18n.t('prompts.kind.translate') }
		]}
		bind:value={filter}
	/>
	{#if editing === 'new'}<PromptForm onSaved={(prompt) => void saved(prompt)} onCancel={cancel} />{/if}
	{#if prompts.error}
		<p class="note" role="alert">{i18n.t('prompts.failed', { error: prompts.error })}</p>
	{:else if !prompts.loaded}
		<p class="note">{i18n.t('prompts.loading')}</p>
	{:else if shown.length === 0}
		<p class="note" role="status">{i18n.t('prompts.none')}</p>
	{/if}
	{#if shown.length}
		<ul class="list" aria-label={i18n.t('chat.prompts')}>
			{#each shown as prompt (prompt.id)}
				{#if editing === prompt.id}
					<li><PromptForm {prompt} onSaved={(changed) => void saved(changed)} onCancel={cancel} /></li>
				{:else}
					<PromptCard {prompt} {onUse} onEdit={() => (editing = prompt.id)} onRemove={() => void remove(prompt)} />
				{/if}
			{/each}
		</ul>
	{/if}
	{#snippet footer()}
		<Button icon="plus" data-new-prompt onclick={() => (editing = 'new')}>{i18n.t('prompts.new')}</Button>
		<span class="grow"></span>
		<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.close')}</Button>
	{/snippet}
</Sheet>

<style>
	.list { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
	.note { margin: 0; font-size: 13px; color: var(--text-2); }
</style>
