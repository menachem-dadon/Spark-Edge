<script lang="ts">
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { untrack } from 'svelte';
	import { starterInputs } from './starters';
	import type { Attachment } from './types';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { goto } from '$app/navigation';
	import { translateParts } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// An empty conversation (3.1): which model will answer, and a few ideas to start from.
	interface Props {
		attachments: readonly Attachment[];
		onSuggest: (text: string) => void;
	}

	let { attachments, onSuggest }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const nameOf = (id: string) => live.library?.models.find((entry) => entry.id === id)?.display_name ?? id;
	// What the first message does: goes to the loaded model, loads the default model, or waits for a choice.
	const active = $derived(chat.active);
	const text = $derived(active.id ? { key: 'chat.ncText' as const, model: nameOf(active.id) } : chat.standby ? { key: 'chat.ncStandby' as const, model: nameOf(chat.standby) } : null);
	const choices = $derived(live.library?.models.some((model) => model.available && !model.draft_only) ?? false);
	let suggestions = $state.raw<ReturnType<typeof chat.starters.visible>>([]);
	$effect(() => {
		void chat.starterRevision;
		const inputs = starterInputs(attachments);
		untrack(() => (suggestions = chat.starters.visible(inputs)));
	});
</script>

<div class="new-chat">
	<div>
		<BrandMark size={132} motion="ambient" />
		<h2>{i18n.t('chat.ncTitle')}</h2>
		{#if text}
			<p>{#each translateParts(i18n.locale, text.key, { model: text.model }) as part, index (index)}{#if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</p>
		{:else if active.state === 'unknown'}
			<p>{i18n.t('chat.modelChecking')}</p>
		{:else if choices}
			<p>{i18n.t('chat.ncChoose')}</p>
			<LinkButton onclick={() => (chat.pickerOpen = true)}>{i18n.t('chat.chooseModel')}</LinkButton>
		{:else}
			<p>{i18n.t('chat.ncNoModel')}</p>
			<LinkButton iconEnd="next" onclick={() => void goto('#/models')}>{i18n.t('chat.ncToModels')}</LinkButton>
		{/if}
		<div class="suggests" role="group" aria-label={i18n.t('chat.suggestions')}>
			{#each suggestions as item (item.id)}
				{@const idea = item[i18n.locale]}
				<button type="button" class="suggest" data-starter={item.id} onclick={() => onSuggest(idea.prompt)}>
					<Icon name={item.icon} /><span>{idea.preview}</span>
				</button>
			{/each}
		</div>
	</div>
</div>

<style>
	.new-chat { flex: 1; overflow: auto; display: grid; place-items: center; text-align: center; padding: 24px; }
	.new-chat h2 { font: 600 26px/1.3 var(--font-display); margin: 14px 0 6px; }
	.new-chat p { color: var(--text-2); margin: 0 0 18px; }
	.suggests { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 620px; margin: 18px auto 0; }
	.suggest { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); font-size: 13px; text-align: start; transition: background var(--m-fast), border-color var(--m-fast); }
	.suggest:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--layer); }
	.suggest :global(svg.i) { color: var(--accent); flex: none; width: 16px; height: 16px; }
</style>
