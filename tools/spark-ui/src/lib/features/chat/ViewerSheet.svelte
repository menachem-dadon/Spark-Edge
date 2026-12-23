<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { attachmentUrl } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { shownName } from './files';
	import { createPreview, removePreview } from './preview';

	// One place to look at things from the chat (3.13, 3.23, 3.24): an attached file, a diagram made larger,
	// or the page of HTML or SVG code. The page runs in a closed frame with no origin and no network (preview.ts).
	const chat = useChat();
	const i18n = useI18n();
	const viewer = $derived(chat.viewer);
	const title = $derived(!viewer ? '' : viewer.kind === 'html' ? (viewer.title ?? i18n.t('chat.codePreview')) : viewer.kind === 'diagram' ? (viewer.title ?? i18n.t('chat.diagram')) : shownName(viewer.attachment.name, i18n.t));
	let failed = $state(false);
	// The page tried to load from the internet, and the reader allowed it for this preview.
	let blocked = $state(false);
	let allowed = $state(false);
	const online = $derived(viewer?.kind === 'html' && (viewer.online === true || allowed));

	$effect(() => {
		void viewer;
		failed = false;
		blocked = false;
		allowed = false;
	});

	function page(code: string, network: boolean): Attachment<HTMLElement> {
		return (node) => {
			const frame = createPreview(code, { online: network, title: i18n.t('chat.codePreview'), onBlocked: () => (blocked = true) });
			node.append(frame);
			return () => removePreview(frame);
		};
	}

	function openChange(open: boolean) {
		if (!open) chat.viewer = null;
	}
</script>

<Sheet open={viewer !== null} {title} onOpenChange={openChange}>
	{#if viewer?.kind === 'html'}
		<p class="callout info"><Icon name="shield" />{i18n.t(online ? 'chat.codePreviewNoteOnline' : 'chat.codePreviewNote')}</p>
		{#if blocked && !online}
			<div class="callout net"><Icon name="globe" /><span class="grow">{i18n.t('chat.previewBlocked')}</span><Button size="sm" onclick={() => (allowed = true)}>{i18n.t('chat.previewAllowNet')}</Button></div>
		{/if}
		{#key online}<div class="preview" {@attach page(viewer.code, online)}></div>{/key}
	{:else if viewer?.kind === 'diagram'}
		<div class="diagram" role="img" aria-label={i18n.t('chat.diagram')}>{@html viewer.svg}</div>
	{:else if viewer?.kind === 'file'}
		{@const file = viewer.attachment}
		{#if failed}
			<p class="callout err"><Icon name="alert" />{i18n.t('chat.previewFailed')}</p>
		{:else if file.type === 'image' && file.attachment}
			<img class="image" src={attachmentUrl(file.attachment)} alt={shownName(file.name, i18n.t)} onerror={() => (failed = true)} />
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
	.preview { height: min(70vh, 640px); border: 1px solid var(--border); border-radius: 12px; background: #FFFFFF; overflow: hidden; }
	.preview :global(iframe) { display: block; width: 100%; height: 100%; border: 0; }
	.net { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
	.net .grow { flex: 1; min-width: 160px; }
	.diagram { overflow: auto; }
	.diagram :global(svg) { max-width: 100%; height: auto; }
	.image { max-width: 100%; border-radius: 12px; border: 1px solid var(--border); }
	.page { width: 100%; border-radius: 8px; border: 1px solid var(--border); }
	audio { width: 100%; }
	.text { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--code-bg); font: 12.5px/1.65 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60vh; overflow: auto; }
</style>
