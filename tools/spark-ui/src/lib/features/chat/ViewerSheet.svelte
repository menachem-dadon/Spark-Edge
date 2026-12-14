<script lang="ts">
	import { attachmentUrl } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// One place to look at things from the chat (3.13, 3.23, 3.24): an attached file, a diagram made larger,
	// or the preview of HTML or SVG code. The preview runs in a closed frame with no scripts and no network.
	const chat = useChat();
	const i18n = useI18n();
	const viewer = $derived(chat.viewer);
	const title = $derived(!viewer ? '' : viewer.kind === 'html' ? i18n.t('chat.codePreview') : viewer.kind === 'diagram' ? i18n.t('chat.diagram') : viewer.attachment.name);
	let failed = $state(false);

	$effect(() => {
		void viewer;
		failed = false;
	});

	function openChange(open: boolean) {
		if (!open) chat.viewer = null;
	}
</script>

<Sheet open={viewer !== null} {title} onOpenChange={openChange}>
	{#if viewer?.kind === 'html'}
		<p class="callout info"><Icon name="shield" />{i18n.t('chat.codePreviewNote')}</p>
		<iframe class="preview" sandbox="" srcdoc={viewer.code} title={i18n.t('chat.codePreview')}></iframe>
	{:else if viewer?.kind === 'diagram'}
		<div class="diagram" role="img" aria-label={i18n.t('chat.diagram')}>{@html viewer.svg}</div>
	{:else if viewer?.kind === 'file'}
		{@const file = viewer.attachment}
		{#if failed}
			<p class="callout err"><Icon name="alert" />{i18n.t('chat.previewFailed')}</p>
		{:else if file.type === 'image' && file.attachment}
			<img class="image" src={attachmentUrl(file.attachment)} alt={file.name} onerror={() => (failed = true)} />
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
				<pre class="text" tabindex="0">{file.text}</pre>
			{:else}
				<p class="muted">{i18n.t('chat.previewNoText')}</p>
			{/if}
			{#each file.pages ?? [] as page, index (page)}
				<img class="page" src={attachmentUrl(page)} alt={i18n.t('chat.previewPage', { page: index + 1 })} loading="lazy" />
			{/each}
		{:else if file.type === 'text'}
			<!-- A long text scrolls inside, and the keyboard must reach it. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<pre class="text" tabindex="0">{file.text ?? ''}</pre>
		{:else}
			<p class="callout err"><Icon name="alert" />{i18n.t('chat.previewFailed')}</p>
		{/if}
	{/if}
</Sheet>

<style>
	.preview { width: 100%; height: min(70vh, 640px); border: 1px solid var(--border); border-radius: 12px; background: #FFFFFF; }
	.diagram { overflow: auto; }
	.diagram :global(svg) { max-width: 100%; height: auto; }
	.image { max-width: 100%; border-radius: 12px; border: 1px solid var(--border); }
	.page { width: 100%; border-radius: 8px; border: 1px solid var(--border); }
	audio { width: 100%; }
	.text { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--code-bg); font: 12.5px/1.65 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60vh; overflow: auto; }
</style>
