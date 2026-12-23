<script lang="ts">
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import { generalFirst, linkOf } from '$lib/design-system/context-place';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { spoken } from '$lib/features/voice/message';
	import { useI18n } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import Markdown from './Markdown.svelte';
	import MessageEditor from './MessageEditor.svelte';
	import { attachmentText } from './request';
	import type { ChatSettings } from './settings';
	import type { ChatMessage } from './types';
	import VersionNav from './VersionNav.svelte';

	interface Props {
		message: ChatMessage;
		versions: string[];
		settings: ChatSettings;
		busy: boolean;
	}

	let { message, versions, settings, busy }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	let editing = $state(false);
	const said = $derived(spoken(message.extra));

	async function copy() {
		let text = message.content || said;
		if (settings.copyTextAsPlain) {
			for (const file of message.extra ?? []) if (file.type === 'text' && file.text) text = attachmentText('File', file.name, file.text) + '\n\n' + text;
		}
		try {
			await navigator.clipboard.writeText(text.trim());
			chat.markCopied(message.id);
		} catch {
			toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		}
	}
</script>

<!-- A right click on the message: its actions, as the buttons under it (wave UI-8.2). Selected text and links get the menu of the app. -->
<ContextMenu label={i18n.t('chat.messageMenu')} disabled={editing} focusable={false} skip={(event) => generalFirst(event) || linkOf(event.target) !== null}>
{#snippet target({ props })}
<div {...props} class={['msg-user', editing && 'editing']} data-message={message.id}>
	{#if message.extra?.length}
		<div class="files" role="list" data-part={message.id} aria-label={i18n.t('chat.attachments')}>
			{#each message.extra as file, index (index)}
				<span role="listitem"><AttachmentChip {file} onOpen={() => (chat.viewer = { kind: 'file', attachment: file })} /></span>
			{/each}
		</div>
	{/if}
	<!-- What was said in a voice message, so it can be read too. -->
	{#if said}<p class="said" data-part={message.id} dir="auto" aria-label={i18n.t('voice.said')}>{said}</p>{/if}
	{#if editing}
		<MessageEditor
			text={message.content}
			canSend={!busy}
			onCancel={() => (editing = false)}
			onSave={(text) => {
				editing = false;
				void chat.edit(message.id, text, false);
			}}
			onSend={(text) => {
				editing = false;
				void chat.edit(message.id, text, true);
			}}
		/>
	{:else if message.content}
		<div class="bubble" data-part={message.id}>
			{#if settings.userMarkdown}<Markdown text={message.content} fold={!settings.fullHeight} />{:else}<p class="plain" dir="auto">{message.content}</p>{/if}
		</div>
	{/if}
	{#if !editing}
		<div class={['msg-tools', versions.length > 1 && 'shown']}>
			<IconButton size="sm" icon={chat.copied === message.id ? 'check' : 'copy'} class={chat.copied === message.id ? 'copied' : ''} label={i18n.t('chat.copy')} onclick={() => void copy()} />
			<IconButton size="sm" icon="edit" label={i18n.t('chat.edit')} disabled={busy} onclick={() => (editing = true)} />
			{#if versions.length > 1}<VersionNav index={versions.indexOf(message.id)} count={versions.length} disabled={busy} onStep={(step) => chat.showVersion(message.id, step)} />{/if}
		</div>
	{/if}
</div>
{/snippet}
<MenuItem icon="copy" onSelect={() => void copy()}>{i18n.t('chat.copy')}</MenuItem>
<MenuItem icon="edit" disabled={busy} onSelect={() => (editing = true)}>{i18n.t('chat.edit')}</MenuItem>
</ContextMenu>

<style>
	.msg-user { position: relative; align-self: flex-end; max-width: 80%; display: grid; gap: 8px; justify-items: end; }
	.msg-user.editing { align-self: stretch; max-width: none; }
	.files { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
	.bubble { background: var(--surface-2); padding: 10px 16px; border-radius: 18px; border-end-end-radius: 6px; line-height: 1.7; overflow-wrap: anywhere; }
	.plain { margin: 0; white-space: pre-wrap; }
	.said { margin: 0; padding-inline: 4px; font-size: 13.5px; line-height: 1.6; color: var(--text-2); white-space: pre-wrap; overflow-wrap: anywhere; }
	/* The tools float in the space under the message, so they take no room until they are needed. */
	.msg-tools { position: absolute; top: 100%; inset-inline-end: 0; display: flex; align-items: center; gap: 2px; opacity: 0; transition: opacity var(--m-fast); }
	.msg-tools.shown { position: static; }
	.msg-user:hover .msg-tools, .msg-tools:focus-within, .msg-tools.shown { opacity: 1; }
</style>
