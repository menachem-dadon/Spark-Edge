<script lang="ts">
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { SwapAsk } from './swap.svelte';

	// Asks before a chosen model, or unloading, stops the answers of a model that others use, and before a model is deleted or a model
	// that does not fit loads or downloads. Esc and "cancel" answer no.
	let { ask }: { ask: SwapAsk } = $props();
	const i18n = useI18n();
	const live = useLive();
	let open = $state(false);
	let confirmed = false;

	// Only a question opens it. The window closes itself, so this does not follow "open".
	$effect(() => {
		const asks = ask.question !== null;
		open = asks;
		if (asks) confirmed = false;
	});
	$effect(() => {
		if (!open && ask.question && !confirmed) ask.answer(false);
	});

	const asked = lasting(() => ask.question);
	const plain = $derived(asked.value && 'title' in asked.value ? asked.value : null);
	const question = $derived(asked.value && !('title' in asked.value) ? asked.value : null);
	const nameOf = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const body = $derived.by(() => {
		if (!question) return '';
		const params = { busy: nameOf(question.busyModel), model: nameOf(question.model ?? ''), name: question.name };
		if (!question.model) {
			if (question.kind === 'agent') return i18n.t(question.name ? 'unload.agent' : 'unload.agentAny', params);
			if (question.kind === 'api') return i18n.t(question.name ? 'unload.api' : 'unload.apiAny', params);
			return i18n.t('unload.chat', params);
		}
		if (question.kind === 'agent') return i18n.t(question.name ? 'swap.agent' : 'swap.agentAny', params);
		if (question.kind === 'api') return i18n.t(question.name ? 'swap.api' : 'swap.apiAny', params);
		if (question.kind === 'helper') return i18n.t('swap.helper', params);
		return i18n.t('swap.chat', params);
	});
</script>

{#if question || plain}
	<ConfirmDialog
		bind:open
		title={plain?.title ?? i18n.t(question?.model ? 'swap.title' : 'unload.title')}
		confirm={plain?.confirm ?? i18n.t(question?.model ? 'swap.confirm' : 'unload.confirm')}
		onConfirm={() => {
			confirmed = true;
			ask.answer(true);
		}}
	>
		{#if plain}
			<div data-ask={plain.mark}>
				{#each plain.text as line, index (index)}<p>{line}</p>{/each}
				{#if plain.files?.length}<ul class="files" dir="ltr">{#each plain.files as file (file)}<li>{file}</li>{/each}</ul>{/if}
			</div>
		{:else if question}
			<p data-swap={question.kind}>{body}</p>
		{/if}
	</ConfirmDialog>
{/if}

<style>
	.files { list-style: none; margin: 10px 0 0; padding: 8px 10px; max-height: 120px; overflow: auto; border-radius: var(--r-s); background: var(--inner); color: var(--text); font: 12px/1.6 var(--font-mono); }
	.files li { overflow-wrap: anywhere; }
	p + p { margin-top: 8px; }
</style>
