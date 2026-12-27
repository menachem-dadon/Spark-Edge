<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { dim } from '$lib/design-system/motion';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { starterInputs } from './starters';
	import type { Attachment } from './types';

	// A few ideas to start a conversation from (3.1). They stay as they first showed. Only a picture or a document that is attached
	// puts an idea about it in the place of one of them.
	interface Props {
		attachments: readonly Attachment[];
		onSuggest: (text: string) => void;
	}

	let { attachments, onSuggest }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const suggestions = $derived.by(() => {
		void chat.starterRevision;
		return chat.starters.visible(starterInputs(attachments));
	});
</script>

<div class="suggests" role="group" aria-label={i18n.t('chat.suggestions')}>
	{#each suggestions as item (item.id)}
		{@const idea = item[i18n.locale]}
		<button type="button" class="suggest" data-starter={item.id} in:dim onclick={() => onSuggest(idea.prompt)}>
			<Icon name={item.icon} /><span>{idea.preview}</span>
		</button>
	{/each}
</div>

<style>
	.suggests { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 620px; margin: 18px auto 0; }
	.suggest { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); font-size: 13px; text-align: start; transition: background var(--m-fast), border-color var(--m-fast); }
	.suggest:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--layer); }
	.suggest :global(svg.i) { color: var(--accent); flex: none; width: 16px; height: 16px; }
</style>
