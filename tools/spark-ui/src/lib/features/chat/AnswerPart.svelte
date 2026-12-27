<script lang="ts">
	import { untrack } from 'svelte';
	import { stretch } from '$lib/design-system/column';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { MadeBlock } from './artifacts';
	import { useChat, type Running } from './chat.svelte';
	import Markdown from './Markdown.svelte';
	import MessageEditor from './MessageEditor.svelte';
	import { paced } from './pace.svelte';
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
		// Pages, drawings and diagrams open beside the conversation. A comparison has no place for them.
		beside?: boolean;
		onEdited: () => void;
	}

	let { part, settings, running, raw, editing, followCode, beside = true, onEdited }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	// null: the thinking follows the setting (open while it is written); a click decides from then on.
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
	const showThink = $derived(thinkOpen ?? (writing && settings.showThinking && !message.content));
	const seconds = $derived(Math.round((message.thinking_ms ?? 0) / 1000));
	// While the thinking is folded, the line that the model thinks now shows beside its button.
	const LINE = 160;
	const thinkLine = $derived(thinking && !showThink ? ((message.reasoning ?? '').slice(-2 * LINE).trimEnd().split('\n').at(-1) ?? '').slice(-LINE) : '');
	let line = $state<HTMLElement | null>(null);
	$effect(() => {
		void thinkLine;
		// Its last words show, and the first ones leave at the start of the line.
		if (line) line.scrollLeft = getComputedStyle(line).direction === 'rtl' ? -line.scrollWidth : line.scrollWidth;
	});
	// It opens and folds in motion, also when it folds by itself at the first word of the answer.
	let body = $state<HTMLElement | null>(null);
	let was: boolean | undefined;
	let move: ReturnType<typeof stretch> | undefined;
	$effect.pre(() => {
		const open = showThink;
		untrack(() => {
			if (body && was !== undefined && was !== open) move = stretch(body);
			was = open;
		});
	});
	$effect(() => {
		void showThink;
		move?.();
		move = undefined;
	});
	const thinkLabel = $derived(i18n.t('chat.thinkingProcess'));
	// What shows of the text and of the thinking while they are written. An answer that another window began comes in one piece.
	const live = $derived(writing && !running?.resumed);
	const answer = paced(() => message.content, () => live);
	const thought = paced(() => message.reasoning ?? '', () => live && showThink);
	const duration = $derived(seconds < 1 ? i18n.t('chat.thoughtShort') : i18n.t('chat.thought', { count: seconds }));
</script>

{#if message.reasoning}
	<div class="think-row">
		<button class="think" aria-expanded={showThink} aria-controls="{uid}-think" onclick={() => (thinkOpen = !showThink)}>
			<Icon name="brain" />{thinkLabel}
			{#if !thinking && message.thinking_ms !== undefined}<span>· {duration}</span>{/if}
			<Icon name="down" class="chev" />
		</button>
		{#if thinkLine}<span class="think-line" bind:this={line} dir="auto" aria-hidden="true">{thinkLine}</span>{/if}
	</div>
	<!-- The thinking grows with its text and has no scroll of its own (8.3.5). -->
	<div class="think-body" id="{uid}-think" bind:this={body} hidden={!showThink} role="region" aria-label={thinkLabel}>
		{#if settings.thinkingMarkdown}<Markdown text={thought.text} streaming={thinking} pace={thought} fold={!settings.fullHeight} {followCode} />{:else}<p class="plain" dir="auto">{thought.text}</p>{/if}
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
	<pre class="raw" data-part={message.id}>{answer.text}</pre>
{:else if message.content}
	<div class="body" data-part={message.id}><Markdown text={answer.text} streaming={writing} pace={answer} fold={!settings.fullHeight} {followCode} {made} onBeside={(item) => (item.open ? view.close() : view.show(item))} /></div>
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
	.think-line { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; font-size: 13px; color: var(--text-2); }
	.think-body { margin: 0 0 12px; padding-inline-start: 14px; border-inline-start: 2px solid var(--border); color: var(--text-2); --ink: var(--text-2); font-size: .9em; line-height: 1.75; }
	.plain { margin: 0; white-space: pre-wrap; }
	.raw { margin: 0 0 12px; white-space: pre-wrap; font: 13px/1.65 var(--font-mono); overflow-wrap: anywhere; }
	.body { overflow-wrap: anywhere; }
	.body:not(:last-child) { margin-bottom: 12px; }
</style>
