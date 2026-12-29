<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { wayBack } from '$lib/features/chat/places';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { translateParts } from '$lib/i18n';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import PromptCard from './PromptCard.svelte';
	import PromptForm from './PromptForm.svelte';
	import { filterPrompts, slashed, usePrompts, type PromptFilter } from './prompts.svelte';
	import PromptText from './PromptText.svelte';
	import type { Prompt } from './types';

	// The prompt library: texts for requests that come again, to find, to use, to write and to change.
	const chat = useChat();
	const shell = useShell();
	const prompts = usePrompts();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const wait = waits(() => !prompts.loaded && !prompts.error);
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
		void prompts.live.prompts;
		void prompts.load();
	});

	// The search takes the focus. The router puts it on the page after a move, so this runs after it too.
	const start = () => {
		if (!scope.away) search?.focus({ preventScroll: true });
	};
	onMount(start);
	afterNavigate(start);

	const back = $derived(wayBack(shell.back, chat));

	// The text goes to the message box of the conversation that the library was opened from.
	function use(text: string) {
		chat.incomingText = text;
		void goto(back.startsWith('#/chat') ? back : wayBack('', chat));
	}

	async function saved(prompt: Prompt) {
		const added = editing === 'new';
		editing = '';
		// A new prompt shows also when the list was filtered to another kind.
		if (added && !filterPrompts([prompt], filter, query).length) {
			filter = 'all';
			query = '';
		}
		toast.say(i18n.t('prompts.saved', { key: slashed(prompt.shortcut) }));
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

<Page section>
	{#snippet head()}
		<div class="page-head">
			<BackLink href={back} label={i18n.t('chat.goBack')} />
			<div class="grow">
				<h2 class="page-title">{i18n.t('chat.prompts')}</h2>
				<div class="page-sub">{#each translateParts(i18n.locale, 'prompts.about', { key: '/', example: i18n.t('prompts.variable') }) as part, index (index)}{#if part.param === 'key'}<kbd>{part.text}</kbd>{:else if part.param}<PromptText text={part.text} />{:else}{part.text}{/if}{/each}</div>
			</div>
			<Button variant="primary" icon="plus" data-new-prompt onclick={() => (editing = 'new')}>{i18n.t('prompts.new')}</Button>
		</div>
		<div class="tools">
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
		</div>
	{/snippet}
	{#if editing === 'new'}<div class="new"><PromptForm onSaved={(prompt) => void saved(prompt)} onCancel={cancel} /></div>{/if}
	{#if prompts.error}
		<p class="note" role="alert">{i18n.t('prompts.failed', { error: prompts.error })}</p>
	{:else if !prompts.loaded || wait.stage === 'shape'}
		<Waiting text={i18n.t('prompts.loading')} shape={wait.stage === 'shape'} kind="tiles" count={4} height={120} />
	{:else if shown.length === 0}
		<p class="note" role="status">{i18n.t('prompts.none')}</p>
	{/if}
	{#if shown.length && wait.stage !== 'shape'}
		<ul class="list" aria-label={i18n.t('chat.prompts')}>
			{#each shown as prompt (prompt.id)}
				{#if editing === prompt.id}
					<li class="wide"><PromptForm {prompt} onSaved={(changed) => void saved(changed)} onCancel={cancel} /></li>
				{:else}
					<PromptCard {prompt} onUse={use} onEdit={() => (editing = prompt.id)} onRemove={() => void remove(prompt)} />
				{/if}
			{/each}
		</ul>
	{/if}
</Page>

<style>
	.page-head { align-items: flex-start; gap: 12px; }
	.grow { flex: 1; min-width: 0; }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-block: 18px 14px; }
	.tools > :global(:first-child) { flex: 1 1 260px; max-width: 420px; }
	.list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 360px), 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
	/* The form has more fields than a card has room for. */
	.wide { grid-column: 1 / -1; }
	.new { margin-block-end: 12px; }
	.note { margin: 0; font-size: 13px; color: var(--text-2); }
</style>
