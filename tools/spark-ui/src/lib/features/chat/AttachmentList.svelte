<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import { hasPicture, tileOf } from './media-size';
	import type { Attachment } from './types';

	// The files of a message: the pictures and the videos first, several of them as equal squares, and the others under them.
	interface Props {
		files: readonly Attachment[];
		part?: string;
		end?: boolean;
	}

	let { files, part, end = false }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const pictures = $derived(files.filter(hasPicture));
	const others = $derived(files.filter((file) => !hasPicture(file)));
	const tile = $derived(tileOf(pictures.length));
</script>

{#snippet item(file: Attachment)}
	<span role="listitem"><AttachmentChip {file} {tile} onOpen={() => (chat.openFile = file)} /></span>
{/snippet}

<div class={['files', end && 'end']} role="list" data-part={part} aria-label={i18n.t('chat.attachments')}>
	{#each pictures as file, index (index)}{@render item(file)}{/each}
	{#if pictures.length && others.length}<span class="line" aria-hidden="true"></span>{/if}
	{#each others as file, index (index)}{@render item(file)}{/each}
</div>

<style>
	.files { display: flex; flex-wrap: wrap; gap: 6px; }
	.files.end { justify-content: flex-end; }
	.files > [role="listitem"] { max-width: 100%; }
	.line { width: 100%; }
</style>
