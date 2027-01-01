<script lang="ts">
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { takePlace, yieldPlace } from '$lib/design-system/motion';
	import { goto } from '$app/navigation';
	import { forChat } from '$lib/features/models/model-info';
	import ProjectModelOffer from '$lib/features/projects/ProjectModelOffer.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { translateParts } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { Snippet } from 'svelte';
	import { useChat } from './chat.svelte';

	// An empty conversation (3.1), over the message box. The model that answers shows in the head of the screen. In a low window the
	// box is at the bottom, and the ideas that stand under it come here.
	let { children }: { children?: Snippet } = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const projects = useProjects();
	const project = $derived(projects.find(chat.draft.project));
	// A computer without any model needs one before the first message.
	const none = $derived(live.library !== null && !live.library.models.some((model) => model.available && forChat(model)));
</script>

<div class={['new-chat', children && 'low']} in:takePlace out:yieldPlace>
	<div>
		<BrandMark size={132} />
		{#if project}
			<div class="nc-proj" data-new-in={project.id}><Icon name="folder" /><span>{#each translateParts(i18n.locale, 'project.inChat', { name: project.name }) as part, index (index)}{#if part.param}<b><bdi>{part.text}</bdi></b>{:else}{part.text}{/if}{/each}</span></div>
		{/if}
		<h2>{i18n.t('chat.ncTitle')}</h2>
		{#if none}
			<p>{i18n.t('chat.ncNoModel')}</p>
			<LinkButton iconEnd="next" onclick={() => void goto('#/discover')}>{i18n.t('chat.ncToModels')}</LinkButton>
		{/if}
		{#if project}<div class="offer"><ProjectModelOffer {project} /></div>{/if}
		{@render children?.()}
	</div>
</div>

<style>
	/* The message box under it, with one line of text, has its middle in the middle of the column. */
	.new-chat { flex: 0 1 auto; min-height: calc(50% - 80px); overflow: auto; scrollbar-gutter: stable; display: grid; place-items: end center; padding-block: 24px 0; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline: calc(24px + var(--list-now)) calc(24px - var(--bar, 0px)); }
	.new-chat, .offer :global(.offer) { text-align: center; }
	.new-chat.low { flex: 1; min-height: 0; place-items: center; padding-bottom: 24px; }
	.new-chat h2 { font: 600 26px/1.3 var(--font-display); margin: 14px 0 6px; }
	.new-chat p { color: var(--text-2); margin: 0 0 18px; }
	.nc-proj { display: flex; width: fit-content; align-items: center; gap: 8px; margin: 2px auto 0; padding: 4px 12px; border-radius: 999px; --corner: round; background: var(--inner); border: 1px solid transparent; font-size: 13px; color: var(--text-2); }
	.nc-proj :global(svg.i) { width: 14px; height: 14px; flex: none; }
	.nc-proj b { color: var(--text); font-weight: 600; }
	.offer { display: grid; justify-items: center; }
	.offer :global(.offer) { justify-items: center; }
</style>
