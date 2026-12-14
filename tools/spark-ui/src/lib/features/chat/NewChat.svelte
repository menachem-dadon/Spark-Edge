<script lang="ts">
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { goto } from '$app/navigation';
	import { translateParts, type MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// An empty conversation (3.1): which model will answer, and a few ideas to start from.
	interface Props {
		onSuggest: (text: string) => void;
	}

	let { onSuggest }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const model = $derived(chat.model);
	const name = $derived(live.library?.models.find((entry) => entry.id === model)?.display_name ?? model);
	const suggestions: { icon: IconName; label: MessageKey; prompt: MessageKey }[] = [
		{ icon: 'sparkle', label: 'chat.s1', prompt: 'chat.s1Prompt' },
		{ icon: 'code', label: 'chat.s2', prompt: 'chat.s2Prompt' },
		{ icon: 'file', label: 'chat.s3', prompt: 'chat.s3Prompt' },
		{ icon: 'lang', label: 'chat.s4', prompt: 'chat.s4Prompt' }
	];
</script>

<div class="new-chat">
	<div>
		<Hive rings={2} size={13} gap={2.4} lit="ambient" width={160} height={140} />
		<h2>{i18n.t('chat.ncTitle')}</h2>
		{#if model}
			<p>{#each translateParts(i18n.locale, 'chat.ncText', { model: name }) as part, index (index)}{#if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</p>
			<div class="suggests">
				{#each suggestions as item (item.label)}
					<button class="suggest" onclick={() => onSuggest(i18n.t(item.prompt))}><Icon name={item.icon} />{i18n.t(item.label)}</button>
				{/each}
			</div>
		{:else}
			<p>{i18n.t('chat.ncNoModel')}</p>
			<LinkButton iconEnd="next" onclick={() => void goto('#/models')}>{i18n.t('chat.ncToModels')}</LinkButton>
		{/if}
	</div>
</div>

<style>
	.new-chat { flex: 1; overflow: auto; display: grid; place-items: center; text-align: center; padding: 24px; }
	.new-chat :global(svg.hive) { display: inline; }
	.new-chat h2 { font: 600 26px/1.3 var(--font-display); margin: 14px 0 6px; }
	.new-chat p { color: var(--text-2); margin: 0 0 18px; }
	.suggests { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 620px; margin: 18px auto 0; }
	.suggest { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); font-size: 13px; text-align: start; transition: background var(--m-fast), border-color var(--m-fast); }
	.suggest:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--layer); }
	.suggest :global(svg.i) { color: var(--accent); width: 16px; height: 16px; }
</style>
