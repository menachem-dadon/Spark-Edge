<script lang="ts">
	import { attachmentUrl } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { shownName } from './file-names';
	import SidePanel from './SidePanel.svelte';
	import type { Attachment } from './types';

	// An attached file beside the conversation (3.13): a picture, a recording, a video, the pages of a PDF or a text.
	interface Props {
		file: Attachment;
		covering: boolean;
		onClose: () => void;
	}

	let { file, covering, onClose }: Props = $props();
	const i18n = useI18n();
	const name = $derived(shownName(file.name, i18n.t));
	let panel = $state<HTMLElement | null>(null);
	let failed = $state(false);

	// Another file starts at its top, and the keyboard goes to the panel.
	$effect(() => {
		void file;
		failed = false;
		panel?.querySelector<HTMLElement>('[data-side-close]')?.focus({ preventScroll: true });
	});
</script>

<SidePanel bind:ref={panel} icon={file.type === 'image' ? 'photo' : 'file'} title={name} closeLabel={i18n.t('chat.previewClose')} {covering} {onClose}>
	{#key file}
		<div class="stage">
			{#if failed}
				<p class="callout err"><Icon name="alert" />{i18n.t('chat.previewFailed')}</p>
			{:else if file.type === 'image' && file.attachment}
				<img class="image" src={attachmentUrl(file.attachment)} alt={name} onerror={() => (failed = true)} />
			{:else if file.type === 'audio' && file.attachment}
				<audio controls src={attachmentUrl(file.attachment)} aria-label={i18n.t('chat.previewAudio')} onerror={() => (failed = true)}></audio>
			{:else if file.type === 'video' && file.attachment}
				<!-- The video is the user's own file; it has no captions to offer. -->
				<!-- svelte-ignore a11y_media_has_caption -->
				<video class="image" controls src={attachmentUrl(file.attachment)} onerror={() => (failed = true)}></video>
			{:else if file.type === 'pdf'}
				{#if file.pages?.length}<p class="muted">{i18n.t('chat.previewPdf', { count: file.pages.length })}</p>{/if}
				{#if file.text?.trim()}
					<!-- A long text scrolls inside, and the keyboard must reach it. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre class="text" class:short={Boolean(file.pages?.length)} tabindex="0">{file.text}</pre>
				{:else}
					<p class="muted">{i18n.t('chat.previewNoText')}</p>
				{/if}
				{#each file.pages ?? [] as page, index (page)}
					<img class="page-image" src={attachmentUrl(page)} alt={i18n.t('chat.previewPage', { page: index + 1 })} loading="lazy" />
				{/each}
			{:else if file.type === 'text'}
				<!-- A long text scrolls inside, and the keyboard must reach it. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<pre class="text" tabindex="0">{file.text ?? ''}</pre>
			{:else}
				<p class="callout err"><Icon name="alert" />{i18n.t('chat.previewFailed')}</p>
			{/if}
		</div>
	{/key}
</SidePanel>

<style>
	.stage { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; display: grid; gap: 14px; align-content: start; padding-block: 14px; padding-inline: 14px calc(14px - var(--bar, 0px)); }
	p { margin: 0; }
	.image { max-width: 100%; border-radius: var(--r-s); border: 1px solid var(--border); }
	.page-image { width: 100%; border-radius: var(--r-s); border: 1px solid var(--border); }
	audio { width: 100%; }
	.text { margin: 0; padding: 12px 14px; border-radius: var(--r-s); background: var(--inner); font: 13px/1.65 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; }
	.text.short { max-height: 45vh; }
</style>
