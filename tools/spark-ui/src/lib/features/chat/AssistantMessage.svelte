<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import { translateParts, type MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat, type Running } from './chat.svelte';
	import Markdown from './Markdown.svelte';
	import MessageEditor from './MessageEditor.svelte';
	import type { ChatSettings } from './settings';
	import type { ChatMessage } from './types';
	import VersionNav from './VersionNav.svelte';

	// One answer (3.3, 3.5, 3.6, 3.8, 3.10, 3.27, 3.28): the thinking, the text, the engine card and the actions.
	interface Props {
		message: ChatMessage;
		versions: string[];
		settings: ChatSettings;
		running: Running | undefined;
		last: boolean;
		busy: boolean;
	}

	let { message, versions, settings, running, last, busy }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	let editing = $state(false);
	let raw = $state(false);
	// null: the thinking follows the setting (open while it is written); a click decides from then on.
	let thinkOpen = $state<boolean | null>(null);
	const uid = $props.id();

	const writing = $derived(running?.message === message.id);
	const thinking = $derived(writing && running?.phase === 'thinking');
	const showThink = $derived(thinkOpen ?? (writing && settings.showThinking && !message.content));
	const seconds = $derived(Math.round((message.thinking_ms ?? 0) / 1000));
	const thinkLabel = $derived(thinking ? i18n.t('chat.thinking') : seconds < 1 ? i18n.t('chat.thoughtShort') : i18n.t('chat.thought', { count: seconds }));
	const timings = $derived(message.timings);
	const cacheShare = $derived(timings && timings.cache_n !== undefined && timings.prompt_n !== undefined && timings.cache_n + timings.prompt_n > 0 ? timings.cache_n / (timings.cache_n + timings.prompt_n) : undefined);
	const showCard = $derived(!writing && settings.stats !== 'hidden' && timings !== undefined && (message.finish === 'stop' || message.finish === 'length' || message.finish === 'aborted' || message.finish === 'tool_calls'));
	const cut = $derived(!writing && (message.finish === 'length' || message.finish === 'aborted'));

	function parts(key: MessageKey, value: string) {
		return translateParts(i18n.locale, key, { value });
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(message.content);
			toast.show(i18n.t('chat.copied'));
		} catch {
			toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		}
	}

	async function endThinking() {
		if (!(await chat.endThinking())) toast.show(i18n.t('chat.thinkingEndFailed'), { tone: 'error' });
	}

	function details() {
		chat.error = { kind: 'engine', message: message.error ?? '', model: message.model };
	}
</script>

{#snippet stat(key: MessageKey, value: string, icon: 'bolt' | 'clock' | 'db' | 'drive' | 'layers' | 'lines', title: MessageKey)}
	<span class="ec" title={i18n.t(title)}><Icon name={icon} />{#each parts(key, value) as part, index (index)}{#if part.param}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
{/snippet}

<div class={['msg-ai', writing && 'streaming']} data-message={message.id} aria-busy={writing}>
	{#if writing && !message.content && !message.reasoning}<span class="spark-line" aria-hidden="true"></span>{/if}
	{#if message.reasoning}
		<div class="think-row">
			<button class="think" aria-expanded={showThink} aria-controls="{uid}-think" onclick={() => (thinkOpen = !showThink)}>
				{#if thinking}<span class="gen-dot" aria-hidden="true"></span>{:else}<Icon name="brain" />{/if}{thinkLabel}<Icon name="down" class="chev" />
			</button>
			{#if thinking}<LinkButton onclick={() => void endThinking()}>{i18n.t('chat.thinkingEnd')}</LinkButton>{/if}
		</div>
		<!-- tabindex: a long thinking scrolls inside, and the keyboard must reach it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class={['think-body', settings.fullHeight && 'full']} id="{uid}-think" hidden={!showThink} tabindex={settings.fullHeight ? undefined : 0} role="region" aria-label={thinkLabel}>
			{#if settings.thinkingMarkdown}<Markdown text={message.reasoning} />{:else}<p class="plain">{message.reasoning}</p>{/if}
		</div>
	{/if}
	{#each message.tool_calls ?? [] as call, index (index)}
		<details class="tool-card">
			<summary><span class="ti"><Icon name="tool" /></span><span>{i18n.t('chat.toolCall')}</span><code>{call.function?.name ?? ''}</code></summary>
			<pre class="tool-body">{call.function?.arguments ?? ''}</pre>
			<p class="muted tool-note">{i18n.t('chat.toolCallSoon')}</p>
		</details>
	{/each}
	{#if editing}
		<MessageEditor
			text={message.content}
			canSend={false}
			onCancel={() => (editing = false)}
			onSave={(text) => {
				editing = false;
				void chat.edit(message.id, text, false);
			}}
			onSend={() => undefined}
		/>
	{:else if raw}
		<pre class="raw">{message.content}</pre>
	{:else if message.content}
		<div class={['body', settings.fullHeight && 'full']}><Markdown text={message.content} />{#if writing}<span class="caret" aria-hidden="true"></span>{/if}</div>
	{/if}
	{#if !writing && message.finish === 'error'}
		<div class="note err"><Icon name="alert" />{i18n.t('chat.failed')}<LinkButton onclick={details}>{i18n.t('chat.details')}</LinkButton></div>
	{/if}
	{#if showCard && timings}
		<div class={['engine-card', !last && !settings.statsOnAll && 'on-hover']} role="group" aria-label={i18n.t('chat.engineCard')}>
			{#if timings.predicted_per_second}{@render stat('chat.ecSpeed', formatNumber(i18n.locale, timings.predicted_per_second), 'bolt', 'chat.ecSpeedTitle')}{/if}
			{#if settings.stats === 'full'}
				<LevelGate min="advanced">
					{#if message.first_token_ms !== undefined}{@render stat('chat.ecFirst', formatNumber(i18n.locale, message.first_token_ms / 1000), 'clock', 'chat.ecFirstTitle')}{/if}
					{#if cacheShare !== undefined}{@render stat('chat.ecCache', `${Math.round(cacheShare * 100)}%`, 'db', 'chat.ecCacheTitle')}{/if}
					{#if timings.drive_bytes !== undefined}{@render stat('chat.ecDrive', formatBytes(i18n.locale, timings.drive_bytes), 'drive', 'chat.ecDriveTitle')}{/if}
				</LevelGate>
				<LevelGate min="developer">
					{#if timings.expert_hit_rate !== undefined}{@render stat('chat.ecExperts', `${Math.round(timings.expert_hit_rate * 100)}%`, 'layers', 'chat.ecExpertsTitle')}{/if}
				</LevelGate>
			{/if}
			{#if timings.predicted_n}<span class="ec" title={i18n.t('chat.ecTokensTitle')}><Icon name="lines" />{i18n.t('chat.ecTokens', { count: timings.predicted_n })}</span>{/if}
			{#if message.finish === 'aborted'}<span class="ec warn"><Icon name="stop" />{i18n.t('chat.stopped')}</span>{/if}
			{#if message.finish === 'length'}<span class="ec warn"><Icon name="alert" />{i18n.t('chat.cut')}</span>{/if}
		</div>
	{:else if !writing && message.finish === 'aborted'}
		<div class="engine-card"><span class="ec warn"><Icon name="stop" />{i18n.t('chat.stopped')}</span></div>
	{/if}
	{#if !writing && !editing}
		<div class="msg-tools">
			<IconButton size="sm" icon="copy" label={i18n.t('chat.copy')} onclick={() => void copy()} />
			<IconButton size="sm" icon="refresh" label={i18n.t('chat.regenerate')} disabled={busy} onclick={() => void chat.regenerate(message.id)} />
			<IconButton size="sm" icon="branch" label={i18n.t('chat.fork')} title={i18n.t('chat.fork')} onclick={() => toast.show(i18n.t('cmd.soonToast', { name: i18n.t('chat.fork'), wave: 'UI-11' }))} />
			<LevelGate min="advanced"><IconButton size="sm" icon="edit" label={i18n.t('chat.edit')} disabled={busy} onclick={() => (editing = true)} /></LevelGate>
			{#if settings.rawSwitch}<IconButton size="sm" icon="code" label={raw ? i18n.t('chat.rendered') : i18n.t('chat.raw')} pressed={raw} onclick={() => (raw = !raw)} />{/if}
			{#if cut && settings.continueButton}<button class="continue" disabled={busy} title={i18n.t('chat.continueHint')} onclick={() => void chat.continueAnswer(message.id)}><Icon name="next" flip />{i18n.t('chat.continue')}</button>{/if}
			{#if versions.length > 1}<VersionNav index={versions.indexOf(message.id)} count={versions.length} disabled={busy} onStep={(step) => chat.showVersion(message.id, step)} />{/if}
		</div>
	{/if}
</div>

<style>
	.msg-ai { line-height: 1.8; min-width: 0; }
	.msg-ai > .spark-line { margin: 2px 0 12px; }
	.think-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
	.think { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding-inline: 10px 8px; border-radius: 999px; background: var(--layer); border: 1px solid var(--border); font-size: 13px; color: var(--text-2); }
	.think:hover { color: var(--text); }
	.think :global(svg.i) { width: 15px; height: 15px; }
	.think :global(.chev) { transition: rotate var(--m-fast) var(--ease); }
	.think[aria-expanded="true"] :global(.chev) { rotate: 180deg; }
	.think-body { margin: 0 0 12px; padding-inline-start: 14px; border-inline-start: 2px solid var(--border); color: var(--text-2); font-size: .9em; line-height: 1.75; max-height: 320px; overflow: auto; }
	.think-body.full, .body.full { max-height: none; --code-max: none; }
	.plain { margin: 0; white-space: pre-wrap; }
	.raw { margin: 0; white-space: pre-wrap; font: 13px/1.65 var(--font-mono); overflow-wrap: anywhere; }
	.body { overflow-wrap: anywhere; }
	.caret { display: inline-block; width: 8px; height: 1em; margin-inline-start: 2px; vertical-align: -2px; border-radius: 3px; background: linear-gradient(180deg, var(--spark-a), var(--spark-b)); animation: blink 1s steps(2, start) infinite; }
	@keyframes blink { to { visibility: hidden; } }
	.tool-card { border: 1px solid var(--border); border-radius: 12px; background: var(--layer); font-size: 13px; margin: 0 0 12px; }
	.tool-card summary { display: flex; align-items: center; gap: 10px; padding-block: 8px; padding-inline: 12px 10px; cursor: pointer; list-style: none; }
	.tool-card .ti { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); flex: none; }
	.tool-card .ti :global(svg.i) { width: 15px; height: 15px; }
	.tool-card code { font: 12px var(--font-mono); color: var(--text-2); direction: ltr; unicode-bidi: isolate; }
	.tool-body { margin: 0; padding: 10px 12px; border-top: 1px solid var(--border); font: 12px/1.6 var(--font-mono); direction: ltr; text-align: start; color: var(--text-2); background: var(--code-bg); white-space: pre-wrap; }
	.tool-note { margin: 0; padding: 6px 12px 8px; font-size: 12px; }
	.note { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-top: 6px; }
	.note.err, .note.err :global(svg.i) { color: var(--danger); }
	.engine-card { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; font-size: 12.5px; color: var(--text-2); margin-top: 4px; }
	.engine-card.on-hover { opacity: 0; transition: opacity var(--m-fast); }
	.msg-ai:hover .engine-card.on-hover, .msg-ai:focus-within .engine-card.on-hover { opacity: 1; }
	.ec { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
	.ec :global(svg.i) { width: 14px; height: 14px; }
	.ec :global(b) { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.ec.warn { color: var(--warning); }
	.msg-tools { display: flex; align-items: center; gap: 2px; margin-top: 6px; }
	.continue { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding-inline: 10px; border-radius: 8px; font-size: 12.5px; font-weight: 600; color: var(--accent); }
	.continue:hover { background: var(--fill-hover); }
	.continue :global(svg.i) { width: 15px; height: 15px; }
	.continue:disabled { opacity: .5; cursor: default; }
</style>
