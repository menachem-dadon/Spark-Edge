<script lang="ts">
	import { stretching } from '$lib/design-system/stretching.svelte';
	import { clock } from '$lib/features/voice/message';
	import { useI18n } from '$lib/state/ui-scope';
	import type { MadeBlock } from './artifacts';
	import { useChat, type Running } from './chat.svelte';
	import Markdown from './Markdown.svelte';
	import { paced } from './pace.svelte';
	import type { ChatSettings } from './settings';
	import { thinkNow } from './think-now.svelte';
	import ThinkCapsule from './ThinkCapsule.svelte';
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
		// Pages, drawings and diagrams open beside the conversation. A comparison has no place for them.
		beside?: boolean;
		onEdited: () => void;
	}

	let { part, settings, running, raw, editing, followCode, beside = true, onEdited }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	// null: the thinking follows the setting (folded, or open while it is written); a click decides from then on.
	let thinkOpen = $state<boolean | null>(null);
	const uid = $props.id();

	const message = $derived(part.message);
	const active = $derived(running?.message === message.id);
	const view = chat.artifacts;
	// The pages, drawings and diagrams of the message: the head of each one has its name, its version and a button that opens it
	// beside the conversation (15.17).
	const made = $derived.by((): MadeBlock[] => {
		const shown = view.shown;
		return !beside ? [] : (view.found.places.get(message.id) ?? []).flatMap(({ key, version }) => {
			const artifact = view.found.all.get(key);
			if (!artifact) return [];
			const { type, title, versions } = artifact;
			return [{ key, version, type, name: title || i18n.t(`art.${type}Name`), code: versions[version]?.code ?? '', count: versions.length, open: shown?.artifact.key === key && shown.version === version }];
		});
	});
	const writing = $derived(active && running !== undefined && !['tools', 'approval', 'limit'].includes(running.phase));
	const thinking = $derived(active && running?.phase === 'thinking');
	const showThink = $derived(thinkOpen ?? (writing && settings.thinkingView === 'full' && !message.content));
	const seconds = $derived(Math.round((message.thinking_ms ?? 0) / 1000));
	// While it is folded, the line that the model writes now shows in the button, or the last ones under it.
	const folded = $derived(thinking && !showThink);
	const now = thinkNow(() => message.reasoning ?? '', () => folded, () => i18n.locale === 'he' && settings.thinkingHebrew);
	const railOpen = $derived(folded && settings.thinkingView === 'timeline' && now.steps.length > 0);
	let railUsed = $state(false);
	$effect.pre(() => {
		if (railOpen) railUsed = true;
	});
	let rail = $state<HTMLElement | null>(null);
	stretching(() => rail, () => railOpen);
	const words = $derived((folded && settings.thinkingView !== 'timeline' && now.steps.at(-1)?.text) || i18n.t('chat.thoughtWord'));
	const time = $derived.by(() => {
		if (thinking) return seconds < 60 ? i18n.t('chat.thoughtNow', { count: Math.max(1, seconds) }) : clock(seconds);
		if (message.thinking_ms === undefined) return '';
		return `\u00B7 ${seconds < 1 ? i18n.t('chat.thoughtLess') : seconds < 60 ? i18n.t('chat.thoughtFor', { count: seconds }) : i18n.t('chat.thoughtMinutes', { time: clock(seconds) })}`;
	});
	// It opens and folds in motion, also when it folds by itself at the first word of the answer.
	let body = $state<HTMLElement | null>(null);
	stretching(() => body, () => showThink);
	const thinkLabel = $derived(i18n.t('chat.thinkingProcess'));
	// What shows of the text and of the thinking while they are written. An answer that another window began comes in one piece.
	const live = $derived(writing && !running?.resumed);
	const answer = paced(() => message.content, () => live);
	const thought = paced(() => message.reasoning ?? '', () => live && showThink);
	const duration = $derived(seconds < 1 ? i18n.t('chat.thoughtShort') : i18n.t('chat.thought', { count: seconds }));
</script>

{#if message.reasoning}
	<div class="think-row">
		<ThinkCapsule {words} {time} live={thinking} open={showThink} label={thinking || message.thinking_ms === undefined ? thinkLabel : `${thinkLabel} \u00B7 ${duration}`} controls="{uid}-think" onToggle={() => (thinkOpen = !showThink)} />
	</div>
	{#if railUsed}<div class="think-rail" bind:this={rail} hidden={!railOpen}><div class="rail-place">{#await import('./ThinkRail.svelte') then { default: ThinkRail }}<ThinkRail steps={now.steps} />{/await}</div></div>{/if}
	<!-- The thinking grows with its text and has no scroll of its own (8.3.5). -->
	<div class="think-body" id="{uid}-think" bind:this={body} hidden={!showThink} role="region" aria-label={thinkLabel}>
		{#if settings.thinkingMarkdown}<Markdown text={thought.view} streaming={thinking} pace={thought} fold={!settings.fullHeight} {followCode} />{:else}<p class="plain" dir="auto">{thought.text}</p>{/if}
	</div>
{/if}
{#if editing}
	{#await import('./MessageEditor.svelte') then { default: MessageEditor }}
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
	{/await}
{:else if raw && message.content}
	<pre class="raw" data-part={message.id}>{answer.text}</pre>
{:else if message.content}
	<div class="body" data-part={message.id}><Markdown text={answer.view} streaming={writing} pace={answer} fold={!settings.fullHeight} {followCode} {made} onBeside={(item) => (item.open ? view.close() : view.show(item))} /></div>
{/if}
{#each message.tool_calls ?? [] as call, index (index)}
	<ToolCard {call} result={part.results.find((item) => item.tool_call_id === call.id)} {active} full={settings.fullHeight} />
{/each}

<style>
	.think-row { margin-bottom: 10px; line-height: 0; }
	.think-rail { margin-bottom: 12px; padding-inline-start: 19px; }
	.rail-place { height: 84px; }
	.think-body { margin: 0 0 12px; padding-inline-start: 14px; border-inline-start: 2px solid var(--border); color: var(--text-2); --ink: var(--text-2); font-size: .875em; line-height: 1.75; }
	.plain { margin: 0; white-space: pre-wrap; }
	.raw { margin: 0 0 12px; white-space: pre-wrap; font: 13px/1.65 var(--font-mono); overflow-wrap: anywhere; }
	.body { overflow-wrap: anywhere; }
	.body:not(:last-child) { margin-bottom: 12px; }
</style>
