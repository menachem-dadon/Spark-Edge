<script lang="ts">
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { untrack } from 'svelte';
	import { starterInputs } from './starters';
	import type { Attachment } from './types';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { goto } from '$app/navigation';
	import { forChat } from '$lib/features/models/model-info';
	import ProjectModelOffer from '$lib/features/projects/ProjectModelOffer.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { translateParts } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// An empty conversation (3.1): a few ideas to start from. The model that answers shows in the head of the screen.
	interface Props {
		attachments: readonly Attachment[];
		onSuggest: (text: string) => void;
	}

	let { attachments, onSuggest }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const projects = useProjects();
	const project = $derived(projects.find(chat.draft.project));
	// A computer without any model needs one before the first message.
	const none = $derived(live.library !== null && !live.library.models.some((model) => model.available && forChat(model)));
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
		{#if project}
			<div class="nc-proj" data-new-in={project.id}><Icon name="folder" /><span>{#each translateParts(i18n.locale, 'project.inChat', { name: project.name }) as part, index (index)}{#if part.param}<b><bdi>{part.text}</bdi></b>{:else}{part.text}{/if}{/each}</span></div>
		{/if}
		<h2>{i18n.t('chat.ncTitle')}</h2>
		{#if none}
			<p>{i18n.t('chat.ncNoModel')}</p>
			<LinkButton iconEnd="next" onclick={() => void goto('#/models')}>{i18n.t('chat.ncToModels')}</LinkButton>
		{/if}
		{#if project}<div class="offer"><ProjectModelOffer {project} /></div>{/if}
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
	.new-chat { flex: 1; overflow: auto; display: grid; place-items: center; text-align: center; padding: 24px; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: calc(24px + var(--list-now)); }
	.new-chat h2 { font: 600 26px/1.3 var(--font-display); margin: 14px 0 6px; }
	.new-chat p { color: var(--text-2); margin: 0 0 18px; }
	.nc-proj { display: flex; width: fit-content; align-items: center; gap: 8px; margin: 2px auto 0; padding: 4px 12px; border-radius: 999px; background: var(--layer); border: 1px solid var(--border); font-size: 12.5px; color: var(--text-2); }
	.nc-proj :global(svg.i) { width: 14px; height: 14px; flex: none; }
	.nc-proj b { color: var(--text); font-weight: 600; }
	.offer { display: grid; justify-items: center; }
	.offer :global(.offer) { justify-items: center; text-align: center; }
	.suggests { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 620px; margin: 18px auto 0; }
	.suggest { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); font-size: 13px; text-align: start; transition: background var(--m-fast), border-color var(--m-fast); }
	.suggest:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--layer); }
	.suggest :global(svg.i) { color: var(--accent); flex: none; width: 16px; height: 16px; }
</style>
