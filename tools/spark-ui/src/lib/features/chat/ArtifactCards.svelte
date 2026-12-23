<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { ARTIFACT_ICONS } from './artifacts';
	import { useChat } from './chat.svelte';

	// The pages, drawings and diagrams of one message, as cards that open them beside the conversation (15.17).
	interface Props {
		message: string;
	}

	let { message }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const view = chat.artifacts;
	const items = $derived((view.found.places.get(message) ?? []).flatMap((place) => {
		const artifact = view.found.all.get(place.key);
		return artifact ? [{ place, artifact }] : [];
	}));
	const shown = $derived(view.shown);
</script>

{#if items.length > 0}
	<div class="art-cards" role="group" aria-label={i18n.t('art.cards')}>
		{#each items as { place, artifact }, index (index)}
			{@const count = artifact.versions.length}
			{@const open = shown?.artifact.key === artifact.key && shown.version === place.version}
			<button class="art-card" data-art={artifact.key} aria-pressed={open} onclick={() => (open ? view.close() : view.show(place))}>
				<span class="at"><Icon name={ARTIFACT_ICONS[artifact.type]} /></span>
				<span class="what">
					<bdi class="nm">{artifact.title || i18n.t(`art.${artifact.type}Name`)}</bdi>
					<span class="sub"><bdi>{i18n.t(artifact.type === 'mermaid' && artifact.title ? 'art.mermaidName' : `art.${artifact.type}`)}</bdi>{#if count > 1}{' · '}{place.version === count - 1 ? i18n.t('art.versions', { count }) : i18n.t('art.versionOf', { number: place.version + 1, count })}{/if}</span>
				</span>
				<span class="go">{i18n.t(open ? 'art.shown' : 'art.open')}<Icon name="next" flip /></span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.art-cards { margin-block: 4px 12px; margin-inline: 0; }
	.art-card { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 78px; padding: 10px 12px; margin-block-end: 8px; border: 1px solid var(--border); border-radius: 14px; background: var(--layer); text-align: start; color: var(--text); transition: border-color var(--m-fast) var(--ease), background var(--m-fast) var(--ease); }
	.art-card:last-child { margin-block-end: 0; }
	.art-card:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
	.art-card[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); }
	.at { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: var(--surface); border: 1px solid var(--border); color: var(--accent); flex: none; }
	.at :global(svg.i) { width: 18px; height: 18px; }
	.what { display: grid; gap: 4px; min-width: 0; }
	.nm { font-weight: 600; font-size: 13.5px; line-height: 1.4; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.sub { font-size: 12px; color: var(--text-2); line-height: 1.4; }
	.go { margin-inline-start: auto; display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 600; color: var(--accent); white-space: nowrap; }
	.go :global(svg.i) { width: 14px; height: 14px; }
</style>
