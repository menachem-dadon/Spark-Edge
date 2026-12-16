<script lang="ts">
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { SwapAsk } from './swap.svelte';

	// Asks before a chosen model stops the answers of the model that holds the slot. Esc and "cancel" answer no.
	let { ask }: { ask: SwapAsk } = $props();
	const i18n = useI18n();
	const live = useLive();
	let open = $state(false);
	let confirmed = false;

	$effect(() => {
		if (!ask.question) return;
		confirmed = false;
		open = true;
	});
	$effect(() => {
		if (!open && ask.question && !confirmed) ask.answer(false);
	});

	const question = $derived(ask.question);
	const nameOf = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const body = $derived.by(() => {
		if (!question) return '';
		const params = { busy: nameOf(question.busyModel), model: nameOf(question.model), name: question.name };
		if (question.kind === 'agent') return i18n.t(question.name ? 'swap.agent' : 'swap.agentAny', params);
		if (question.kind === 'api') return i18n.t(question.name ? 'swap.api' : 'swap.apiAny', params);
		if (question.kind === 'helper') return i18n.t('swap.helper', params);
		return i18n.t('swap.chat', params);
	});
</script>

{#if question}
	<ConfirmDialog
		bind:open
		title={i18n.t('swap.title')}
		confirm={i18n.t('swap.confirm')}
		onConfirm={() => {
			confirmed = true;
			ask.answer(true);
		}}
	>
		<p data-swap={question.kind}>{body}</p>
	</ConfirmDialog>
{/if}
