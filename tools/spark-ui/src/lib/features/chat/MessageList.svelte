<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import AssistantMessage from './AssistantMessage.svelte';
	import { useChat } from './chat.svelte';
	import type { ChatSettings } from './settings';
	import { siblingsOf } from './tree';
	import { turnsOf } from './turns';
	import UserMessage from './UserMessage.svelte';

	// The messages of the open conversation, from the first to the current version of the last one.
	// While an answer is written the list follows it, unless the reader scrolled up (3.26).
	interface Props {
		settings: ChatSettings;
	}

	let { settings }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	let box = $state<HTMLElement | null>(null);
	// The reader is at the end of the list, so new text keeps it there.
	let atEnd = $state(true);

	const conversation = $derived(chat.current);
	const path = $derived(chat.path);
	const running = $derived(conversation ? chat.running[conversation.id] : undefined);
	const busy = $derived(running !== undefined);
	const turns = $derived(turnsOf(path));
	const lastAnswer = $derived(turns.findLast((turn) => turn.kind === 'answer'));
	const growth = $derived(path.reduce((size, message) => size + message.content.length + (message.reasoning?.length ?? 0), path.length * 1000));

	function onScroll() {
		if (!box) return;
		atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
	}

	function toEnd(smooth = false) {
		box?.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
		atEnd = true;
	}

	// A conversation opens at its end.
	$effect(() => {
		void conversation?.id;
		void tick().then(() => toEnd());
	});

	// New text follows the reader who is at the end, when the setting allows.
	$effect(() => {
		void growth;
		if (!atEnd || (busy && !settings.autoScroll)) return;
		void tick().then(() => toEnd());
	});

	// A new message from this window always scrolls to it.
	$effect(() => {
		void path.length;
		if (busy) void tick().then(() => toEnd());
	});
</script>

<div class="msgs-wrap">
	<div class="msgs" bind:this={box} onscroll={onScroll} role="log" aria-label={i18n.t('chat.messages')} aria-live="off">
		<div class="msgs-inner">
			{#if settings.showSystem && settings.systemPrompt.trim()}
				<div class="system"><span class="sys-title"><Icon name="settings" />{i18n.t('chat.systemShown')}</span><p>{settings.systemPrompt}</p></div>
			{/if}
			{#if conversation}
				{#each turns as turn (turn.kind === 'user' ? turn.message.id : turn.id)}
					{#if turn.kind === 'user'}
						<UserMessage message={turn.message} versions={siblingsOf(conversation.messages, turn.message.id)} {settings} {busy} />
					{:else}
						<AssistantMessage answer={turn} versions={siblingsOf(conversation.messages, turn.id)} {settings} {running} last={turn === lastAnswer} {busy} />
					{/if}
				{/each}
			{/if}
		</div>
	</div>
	{#if !atEnd}
		<IconButton icon="down" class="to-end" label={i18n.t('chat.toBottom')} onclick={() => toEnd(true)} />
	{/if}
</div>

<style>
	.msgs-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
	.msgs { flex: 1; overflow: auto; padding: 28px 24px 12px; }
	.msgs-inner { max-width: var(--read-w); margin: 0 auto; display: flex; flex-direction: column; gap: 24px; font-size: calc(var(--fs-body) * var(--chat-scale, 1)); }
	.system { border: 1px dashed var(--control-border); border-radius: 12px; padding: 10px 14px; font-size: .9em; color: var(--text-2); background: var(--layer); }
	.system .sys-title { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; }
	.system .sys-title :global(svg.i) { width: 14px; height: 14px; }
	.system p { margin: 4px 0 0; white-space: pre-wrap; line-height: 1.7; }
	.msgs-wrap :global(.to-end) { position: absolute; bottom: 12px; inset-inline-start: 50%; translate: -50% 0; background: var(--surface); border: 1px solid var(--border); border-radius: 50%; box-shadow: var(--shadow-sm); }
	.msgs-wrap :global(.to-end:dir(rtl)) { translate: 50% 0; }
	.msgs-wrap :global(.to-end:hover) { background: var(--surface-2); }
</style>
