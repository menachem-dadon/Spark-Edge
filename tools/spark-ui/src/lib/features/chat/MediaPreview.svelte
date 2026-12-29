<script lang="ts">
	import { attachmentUrl } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { clock } from '$lib/features/voice/message';
	import { useI18n } from '$lib/state/ui-scope';
	import type { Attachment } from './types';

	// A picture or a video of a message, large enough to see what is in it. A click opens it beside the conversation. It fills the
	// place that AttachmentChip keeps for it, and loads with the first one.
	interface Props {
		file: Attachment;
		name: string;
		// The side of a square. Without it the preview has the shape of the file.
		tile?: number;
		onOpen: () => void;
		onRemove?: () => void;
		onFail: () => void;
	}

	let { file, name, tile, onOpen, onRemove, onFail }: Props = $props();
	const i18n = useI18n();
	const id = $derived(file.attachment ?? '');
	const video = $derived(file.type === 'video');
	let look = $state.raw<{ id: string; poster: string; seconds?: number }>();
	const seen = $derived(look?.id === id ? look : undefined);
	const source = $derived(video ? seen?.poster : attachmentUrl(id));
	const length = $derived(file.seconds ?? seen?.seconds);
	const label = $derived(`${i18n.t('chat.preview', { name })}${video && length ? `, ${clock(length)}` : ''}`);

	$effect(() => {
		if (!video) return;
		const now = id;
		import('./video-look').then(({ lookOf }) => lookOf(now)).then(
			({ poster, seconds }) => (look = { id: now, poster, seconds }),
			() => now === id && onFail()
		);
	});
</script>

<button type="button" class={['open', tile && 'tile']} aria-label={label} data-tip={name} onclick={onOpen}>
	{#if source}<img src={source} alt="" loading={tile ? undefined : 'lazy'} decoding="async" draggable="false" onerror={onFail} />{/if}
	{#if video}
		<span class={['play', tile !== undefined && tile < 100 && 'small']}><Icon name="play" /></span>
		{#if length}<span class="length ltr">{clock(length)}</span>{/if}
	{/if}
</button>
{#if onRemove}<IconButton size="sm" icon="x" class="remove" label={i18n.t('chat.removeFile', { name })} onclick={onRemove} />{/if}

<style>
	.open { position: relative; display: block; width: 100%; height: 100%; border-radius: var(--r-m); overflow: hidden; background: var(--inner); }
	.open.tile { border-radius: var(--r-s); }
	/* A thin line, so a white picture has an edge on a white page. */
	.open::after { content: ''; position: absolute; inset: 0; border-radius: inherit; --corner: inherit; border: 1px solid color-mix(in srgb, var(--text) 14%, transparent); transition: background-color var(--m-fast); }
	.open:hover::after { background: color-mix(in srgb, var(--text) 7%, transparent); }
	img { display: block; width: 100%; height: 100%; object-fit: contain; }
	.tile img { object-fit: cover; }
	.play, .length { position: absolute; background: rgb(0 0 0 / .62); color: #fff; }
	.play { inset: 0; margin: auto; width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; --corner: round; }
	.play :global(svg.i) { width: 20px; height: 20px; }
	.play.small { width: 32px; height: 32px; }
	.play.small :global(svg.i) { width: 16px; height: 16px; }
	.length { bottom: 6px; inset-inline-end: 6px; padding: 0 6px; border-radius: var(--r-s); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
	:global(.media .icon-btn.sm.remove) { position: absolute; top: 4px; inset-inline-end: 4px; width: 24px; height: 24px; border-radius: 50%; --corner: round; background: var(--surface); color: var(--text); box-shadow: 0 0 0 1px var(--border); }
	:global(.media .icon-btn.sm.remove:hover) { background: var(--surface-2); }
</style>
