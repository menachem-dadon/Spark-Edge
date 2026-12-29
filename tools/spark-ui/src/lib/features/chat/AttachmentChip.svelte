<script lang="ts">
	import type { IconName } from '$lib/design-system/icons';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { clock } from '$lib/features/voice/message';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { shownName } from './file-names';
	import { hasPicture, previewSize } from './media-size';
	import type { Attachment } from './types';

	// A file attached to a message (3.13): a picture or a video shows itself, and any other file its name and its size. A click opens
	// the viewer.
	interface Props {
		file: Attachment;
		// The side of the square of a picture. Without it the picture has its own shape.
		tile?: number;
		onOpen: () => void;
		onRemove?: () => void;
	}

	let { file, tile, onOpen, onRemove }: Props = $props();
	const i18n = useI18n();
	const icons: Record<Attachment['type'], IconName> = { image: 'photo', audio: 'mic', video: 'play', pdf: 'file', text: 'file' };
	const name = $derived(shownName(file.name, i18n.t));
	const detail = $derived(file.width && file.height ? `${file.width}x${file.height}` : file.seconds ? clock(file.seconds) : file.size ? formatBytes(i18n.locale, file.size) : '');
	// A picture that the browser cannot show is a file like the others.
	let failed = $state<string>();
</script>

{#if hasPicture(file) && failed !== file.attachment}
	{@const size = tile ? { width: tile, height: tile } : previewSize(file)}
	<!-- The place is there before the preview, so nothing jumps. -->
	<span class="media" style:width="{size.width}px" style:aspect-ratio="{size.width} / {size.height}">
		{#await import('./MediaPreview.svelte') then { default: MediaPreview }}<MediaPreview {file} {name} {tile} {onOpen} {onRemove} onFail={() => (failed = file.attachment)} />{/await}
	</span>
{:else}
<span class="attach">
	<button type="button" class="open" aria-label={i18n.t('chat.preview', { name })} onclick={onOpen}>
		<span class="thumb"><Icon name={icons[file.type]} /></span>
		<bdi>{name}</bdi>
		{#if detail}<span class="muted ltr">{detail}</span>{/if}
	</button>
	{#if onRemove}<IconButton size="sm" icon="x" class="remove" label={i18n.t('chat.removeFile', { name })} onclick={onRemove} />{/if}
</span>
{/if}

<style>
	.media { position: relative; display: block; max-width: 100%; }
	.attach { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding-block: 6px; padding-inline: 8px 10px; border: 1px solid transparent; border-radius: var(--r-s); font-size: 13px; background: var(--inner); }
	.open { display: inline-flex; align-items: center; gap: 8px; min-width: 0; text-align: start; border-radius: var(--r-s); }
	.open bdi { min-width: 0; max-width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.thumb { display: grid; place-items: center; width: 36px; height: 28px; border-radius: var(--r-s); flex: none; color: var(--text-2); background: linear-gradient(135deg, #CFE8F7, #E6DCFB); }
	:global([data-theme="dark"]) .thumb { background: linear-gradient(135deg, #12405A, #33235E); }
	.thumb :global(svg.i) { width: 16px; height: 16px; }
	.attach :global(.remove) { width: 24px; height: 24px; margin-inline-start: 4px; }
</style>
