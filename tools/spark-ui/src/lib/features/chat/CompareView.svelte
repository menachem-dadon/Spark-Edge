<script lang="ts">
	import { goto } from '$app/navigation';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { forChat, isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import type { Comparison, Side } from './compare.svelte';
	import CompareColumn from './CompareColumn.svelte';
	import type { ChatSettings } from './settings';

	// One question to two models, side by side (15.16). They answer in turns, or together when the user loads both.
	interface Props {
		comparison: Comparison;
		settings: ChatSettings;
	}

	let { comparison, settings }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();

	const models = $derived((live.library?.models ?? []).filter((model) => forChat(model) && model.available && !model.missing));
	const nameOf = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const memory = $derived(live.metrics?.memory?.total_bytes ?? 0);
	const question = $derived(comparison.path(comparison.sides[0]).findLast((message) => message.role === 'user'));
	const note = $derived(
		comparison.fellBack ? i18n.t(comparison.fellBack === 'memory' ? 'compare.noMemory' : 'compare.notTogether')
		: comparison.bothLoaded || comparison.together ? i18n.t('compare.together')
		: i18n.t('compare.turns', { memory: formatBytes(i18n.locale, memory) })
	);

	// Why a question was not sent.
	$effect(() => {
		const refusal = chat.compare.refusal;
		if (!refusal) return;
		chat.compare.refusal = null;
		const text = 'model' in refusal ? i18n.t(refusal.kind === 'vision' ? 'compare.noVision' : 'compare.missing', { model: nameOf(refusal.model) }) : i18n.t(refusal.kind === 'models' ? 'compare.twoModels' : 'compare.otherRuns');
		toast.show(text, { tone: 'error' });
	});

	let leaving = $state(false);
	async function end() {
		leaving = true;
		try {
			await chat.compare.end();
			chat.startNew();
			await goto('#/chat');
		} finally {
			leaving = false;
		}
	}

	// A new conversation with the chosen answer. Its model loads when it is not in memory, as the user chose to go on with it.
	async function pick(side: Side, other: Side) {
		leaving = true;
		try {
			const id = await chat.branch(side.answer, comparison.conversation?.name || i18n.t('chat.untitled'), { model: side.model, over: nameOf(other.model) });
			if (!id) return;
			await chat.compare.end();
			const entry = live.library?.models.find((model) => model.id === side.model);
			await goto(`#/chat/${id}`);
			if (isLoaded(runtimeStatus(live.models, side.model)) || (entry && (await actions.load(entry)))) chat.choose(side.model);
			toast.show(i18n.t('compare.picked', { model: nameOf(side.model) }));
		} catch (reason) {
			toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			leaving = false;
		}
	}
</script>

<div class="compare" data-compare>
	<div class="cmp-bar">
		<Icon name={comparison.fellBack ? 'alert' : 'info'} />
		<span class="grow" role="status">{note}</span>
		<Button size="sm" disabled={leaving} data-end-compare onclick={() => void end()}>{i18n.t('compare.end')}</Button>
	</div>
	{#if models.length < 2}
		<p class="few">{i18n.t('compare.oneModel')} <LinkButton iconEnd="next" onclick={() => void goto('#/discover')}>{i18n.t('compare.discover')}</LinkButton></p>
	{/if}
	{#if question}
		<div class="cmp-prompt">
			<div class="asked">
				{#if question.extra?.length}
					<div class="files">{#each question.extra as file, index (index)}<AttachmentChip {file} onOpen={() => (chat.viewer = { kind: 'file', attachment: file })} />{/each}</div>
				{/if}
				{#if question.content}<div class="bubble" dir="auto">{question.content}</div>{/if}
			</div>
		</div>
	{/if}
	<div class="cmp-cols">
		{#each comparison.sides as side, index (index)}
			{@const other = comparison.sides[index === 0 ? 1 : 0]}
			<CompareColumn {comparison} {side} {other} {index} {models} {settings} {leaving} onPick={() => void pick(side, other)} />
		{/each}
	</div>
</div>

<style>
	.compare { flex: 1; min-height: 0; display: flex; flex-direction: column; }
	.cmp-bar { flex: none; display: flex; align-items: center; gap: 10px; margin: 14px 16px 0; padding-block: 8px; padding-inline: 10px 14px; border-radius: 12px; background: var(--accent-soft); font-size: 13px; line-height: 1.55; }
	.cmp-bar > :global(svg.i) { color: var(--accent); width: 18px; height: 18px; flex: none; }
	.grow { flex: 1; }
	.few { margin: 12px 20px 0; font-size: 13px; color: var(--text-2); }
	.cmp-prompt { flex: none; display: flex; justify-content: flex-end; padding: 14px 20px 4px; }
	.asked { max-width: 80%; display: grid; gap: 8px; justify-items: end; }
	.files { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
	.bubble { max-height: 30vh; overflow: auto; background: var(--surface-2); padding: 10px 16px; border-radius: 18px; border-end-end-radius: 6px; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
	.cmp-cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; padding: 10px 16px 6px; }
	/* A narrow window: one answer under the other, and the whole comparison scrolls. */
	@media (max-width: 700px) {
		.compare { overflow: auto; }
		.cmp-cols { flex: none; grid-template-columns: minmax(0, 1fr); }
	}
</style>
