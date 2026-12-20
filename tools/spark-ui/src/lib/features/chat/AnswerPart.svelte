<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat, type Running } from './chat.svelte';
	import Markdown from './Markdown.svelte';
	import MessageEditor from './MessageEditor.svelte';
	import type { ChatSettings } from './settings';
	import ToolCard from './ToolCard.svelte';
	import type { AnswerPart } from './turns';

	// One message of an answer: the thinking, the text, and the tools the model asked for after it.
	interface Props {
		part: AnswerPart;
		settings: ChatSettings;
		running: Running | undefined;
		raw: boolean;
		editing: boolean;
		followCode: boolean;
		onEdited: () => void;
	}

	let { part, settings, running, raw, editing, followCode, onEdited }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	// null: the thinking follows the setting (open while it is written); a click decides from then on.
	let thinkOpen = $state<boolean | null>(null);
	const uid = $props.id();

	const message = $derived(part.message);
	const active = $derived(running?.message === message.id);
	const writing = $derived(active && running !== undefined && !['tools', 'approval', 'limit'].includes(running.phase));
	const thinking = $derived(active && running?.phase === 'thinking');
	const showThink = $derived(thinkOpen ?? (writing && settings.showThinking && !message.content));
	const seconds = $derived(Math.round((message.thinking_ms ?? 0) / 1000));
	const thinkLabel = $derived(thinking ? i18n.t('chat.thinking') : seconds < 1 ? i18n.t('chat.thoughtShort') : i18n.t('chat.thought', { count: seconds }));

	async function endThinking() {
		if (!(await chat.endThinking())) toast.show(i18n.t('chat.thinkingEndFailed'), { tone: 'error' });
	}
</script>

{#if message.reasoning}
	<div class="think-row">
		<button class="think" aria-expanded={showThink} aria-controls="{uid}-think" onclick={() => (thinkOpen = !showThink)}>
			{#if thinking}<span class="gen-dot" aria-hidden="true"></span>{:else}<Icon name="brain" />{/if}{thinkLabel}<Icon name="down" class="chev" />
		</button>
		{#if thinking}<LinkButton onclick={() => void endThinking()}>{i18n.t('chat.thinkingEnd')}</LinkButton>{/if}
	</div>
	<!-- The thinking grows with its text and has no scroll of its own (8.3.5). -->
	<div class="think-body" id="{uid}-think" hidden={!showThink} role="region" aria-label={thinkLabel}>
		{#if settings.thinkingMarkdown}<Markdown text={message.reasoning} streaming={thinking} fold={!settings.fullHeight} {followCode} />{:else}<p class="plain" dir="auto">{message.reasoning}</p>{/if}
	</div>
{/if}
{#if editing}
	<MessageEditor
		text={message.content}
		canSend={false}
		onCancel={onEdited}
		onSave={(text) => {
			onEdited();
			void chat.edit(message.id, text, false);
		}}
		onSend={() => undefined}
	/>
{:else if raw && message.content}
	<pre class="raw">{message.content}</pre>
{:else if message.content}
	<div class="body"><Markdown text={message.content} streaming={writing} fold={!settings.fullHeight} {followCode} /></div>
{/if}
{#each message.tool_calls ?? [] as call, index (index)}
	<ToolCard {call} result={part.results.find((item) => item.tool_call_id === call.id)} {active} full={settings.fullHeight} />
{/each}

<style>
	.think-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
	.think { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding-inline: 10px 8px; border-radius: 999px; background: var(--layer); border: 1px solid var(--border); font-size: 13px; color: var(--text-2); }
	.think:hover { color: var(--text); }
	.think :global(svg.i) { width: 15px; height: 15px; }
	.think :global(.chev) { transition: rotate var(--m-fast) var(--ease); }
	.think[aria-expanded="true"] :global(.chev) { rotate: 180deg; }
	.think-body { margin: 0 0 12px; padding-inline-start: 14px; border-inline-start: 2px solid var(--border); color: var(--text-2); font-size: .9em; line-height: 1.75; }
	.plain { margin: 0; white-space: pre-wrap; }
	.raw { margin: 0 0 12px; white-space: pre-wrap; font: 13px/1.65 var(--font-mono); overflow-wrap: anywhere; }
	.body { overflow-wrap: anywhere; }
	.body:not(:last-child) { margin-bottom: 12px; }
</style>
