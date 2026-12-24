<script lang="ts">
	import { attachmentUrl } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { shownName } from './files';

	// One place to look at things from the chat (3.13, 3.23, 3.24): an attached file beside the conversation, and a page or a diagram
	// over the whole window (FullView).
	const chat = useChat();
	const i18n = useI18n();
	const file = $derived(chat.viewer?.kind === 'file' ? chat.viewer.attachment : null);
	let failed = $state(false);

	$effect(() => {
		void file;
		failed = false;
	});

	function openChange(open: boolean) {
		if (!open) chat.viewer = null;
	}
</script>

<Late when={chat.viewer !== null && !file} load={() => import('./FullView.svelte')}>{#snippet children({ default: FullView })}<FullView />{/snippet}</Late>
<Sheet open={file !== null} title={file ? shownName(file.name, i18n.t) : ''} onOpenChange={openChange}>
	{#if file}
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
	.image { max-width: 100%; border-radius: 12px; border: 1px solid var(--border); }
	.page { width: 100%; border-radius: 8px; border: 1px solid var(--border); }
	audio { width: 100%; }
	.text { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--code-bg); font: 12.5px/1.65 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60vh; overflow: auto; }
</style>
