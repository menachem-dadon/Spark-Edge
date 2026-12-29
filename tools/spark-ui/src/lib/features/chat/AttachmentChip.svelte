<script lang="ts">
	import { attachmentUrl } from '$lib/api/client';
	import type { IconName } from '$lib/design-system/icons';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { clock } from '$lib/features/voice/message';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { shownName } from './file-names';
	import type { Attachment } from './types';

	// A file attached to a message (3.13): a small preview, the name and its size. A click opens the viewer.
	interface Props {
		file: Attachment;
		onOpen: () => void;
		onRemove?: () => void;
	}

	let { file, onOpen, onRemove }: Props = $props();
	const i18n = useI18n();
	const icons: Record<Attachment['type'], IconName> = { image: 'photo', audio: 'mic', video: 'play', pdf: 'file', text: 'file' };
	const name = $derived(shownName(file.name, i18n.t));
	const detail = $derived(file.width && file.height ? `${file.width}x${file.height}` : file.seconds ? clock(file.seconds) : file.size ? formatBytes(i18n.locale, file.size) : '');
</script>

<span class="attach">
	<button type="button" class="open" aria-label={i18n.t('chat.preview', { name })} onclick={onOpen}>
		{#if file.type === 'image' && file.attachment}
			<img class="thumb" src={attachmentUrl(file.attachment)} alt="" />
		{:else}
			<span class="thumb icon"><Icon name={icons[file.type]} /></span>
		{/if}
		<bdi>{name}</bdi>
		{#if detail}<span class="muted ltr">{detail}</span>{/if}
	</button>
	{#if onRemove}<IconButton size="sm" icon="x" class="remove" label={i18n.t('chat.removeFile', { name })} onclick={onRemove} />{/if}
</span>

<style>
	.attach { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding-block: 6px; padding-inline: 8px 10px; border: 1px solid transparent; border-radius: var(--r-s); font-size: 13px; background: var(--inner); }
	.open { display: inline-flex; align-items: center; gap: 8px; min-width: 0; text-align: start; border-radius: var(--r-s); }
	.open bdi { min-width: 0; max-width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.thumb { width: 36px; height: 28px; border-radius: var(--r-s); object-fit: cover; flex: none; background: linear-gradient(135deg, #CFE8F7, #E6DCFB); }
	:global([data-theme="dark"]) .thumb { background: linear-gradient(135deg, #12405A, #33235E); }
	.thumb.icon { display: grid; place-items: center; color: var(--text-2); }
	.thumb.icon :global(svg.i) { width: 16px; height: 16px; }
	.attach :global(.remove) { width: 24px; height: 24px; margin-inline-start: 4px; }
</style>
