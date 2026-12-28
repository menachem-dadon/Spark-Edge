<script lang="ts">
	import type { Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import { generalFirst, linkOf } from '$lib/design-system/context-place';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { isMoe } from '$lib/features/models/model-info';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import AnswerPart from './AnswerPart.svelte';
	import { CONTEXT_FULL, useChat, type Running } from './chat.svelte';
	import type { ChatSettings } from './settings';
	import { finishOf, roundsOf, textOf, timingsOf, type Answer } from './turns';
	import VersionNav from './VersionNav.svelte';

	// One answer (3.3, 3.5, 3.6, 3.8, 3.10, 3.27, 3.28): its thinking, text and tools, the engine card and the actions.
	interface Props {
		answer: Answer;
		versions: string[];
		settings: ChatSettings;
		running: Running | undefined;
		last: boolean;
		busy: boolean;
		followCode: boolean;
		// The answer fills the screen under its question, also while it is short.
		roomy: boolean;
		// The summaries that were made at one message, and whether there are any.
		notes: Snippet<[string]>;
		noted: (message: string) => boolean;
	}

	let { answer, versions, settings, running, last, busy, followCode, roomy, notes, noted }: Props = $props();
	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const level = useLevel();
	let editing = $state(false);
	let raw = $state(false);

	const writing = $derived(running !== undefined && answer.parts.some((part) => part.message.id === running.message));
	// The numbers and the buttons of an answer that was written here keep their place from its start, so they show up at its end
	// without moving the text.
	let wrote = $state(false);
	$effect.pre(() => {
		if (writing) wrote = true;
	});
	const finish = $derived(finishOf(answer));
	const failed = $derived(answer.last.role === 'assistant' ? answer.last : undefined);
	const firstToken = $derived(answer.parts[0]?.message.first_token_ms);
	const timings = $derived(timingsOf(answer));
	// The drive and the experts belong only to a model made of experts (MoE), the model that wrote this answer (8.3.14).
	const live = useLive();
	const writer = $derived(answer.parts.findLast((part) => part.message.model)?.message.model);
	const moe = $derived.by(() => {
		const entry = live.library?.models.find((item) => item.id === writer);
		return entry !== undefined && isMoe(entry);
	});
	const cache = $derived.by(() => {
		const cached = timings?.cache_n;
		const read = timings?.prompt_n;
		return cached !== undefined && read !== undefined && cached + read > 0 ? { cached, read, total: cached + read } : undefined;
	});
	const showCard = $derived(!writing && settings.stats !== 'hidden' && timings !== undefined && (finish === 'stop' || finish === 'length' || finish === 'aborted'));
	const cut = $derived(!writing && (finish === 'length' || finish === 'aborted'));
	// The text that the edit button changes: the last one of the answer.
	const edited = $derived((answer.parts.findLast((part) => part.message.content) ?? answer.parts.at(-1))?.message.id);
	const rounds = $derived(tools.settings.behavior.round_stats && !writing ? roundsOf(answer) : []);

	function parts(key: MessageKey, value: string) {
		return translateParts(i18n.locale, key, { value });
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(textOf(answer));
			chat.markCopied(answer.id);
		} catch {
			toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		}
	}

	// A new conversation that goes up to this answer. The one that is open stays as it is.
	let branching = $state(false);
	async function branch() {
		if (branching) return;
		branching = true;
		try {
			const id = await chat.branch(answer.last.id, i18n.t('branch.name', { name: chat.current?.name || i18n.t('chat.untitled') }));
			if (!id) return;
			toast.say(i18n.t('branch.opened'));
			await goto(`#/chat/${id}`);
		} catch (reason) {
			toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			branching = false;
		}
	}

	const seconds = (ms: number) => formatNumber(i18n.locale, ms / 1000);

	function details() {
		chat.error = { kind: failed?.error === CONTEXT_FULL ? 'context' : 'engine', message: failed?.error ?? '', model: failed?.model };
	}
</script>

{#snippet stat(key: MessageKey, value: string, icon: 'bolt' | 'clock' | 'db' | 'drive' | 'layers' | 'lines', title: MessageKey, params: Params = {})}
	<span class="ec" {...tip(i18n.t(title, params))}><Icon name={icon} />{#each parts(key, value) as part, index (index)}{#if part.param}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
{/snippet}

<!-- A right click on the answer: its actions, as the buttons under it (wave UI-8.2). Selected text and links get the menu of the app. -->
<ContextMenu label={i18n.t('chat.answerMenu')} disabled={writing || editing} focusable={false} skip={(event) => generalFirst(event) || linkOf(event.target) !== null}>
{#snippet target({ props })}
<div {...props} class={['msg-ai', writing && 'streaming', roomy && 'roomy', wrote && 'wrote']} data-message={answer.id} aria-busy={writing}>
	{#each answer.parts as part (part.message.id)}
		<AnswerPart {part} {settings} {running} {raw} {followCode} editing={editing && part.message.id === edited} onEdited={() => (editing = false)} />
		<!-- A summary in the middle of an answer, between its rounds of tools. One after the whole answer shows under it. -->
		{#each [part.message, ...part.results] as { id } (id)}{#if id !== answer.last.id && noted(id)}<div class="mid">{@render notes(id)}</div>{/if}{/each}
	{/each}
	{#if writing && running?.phase === 'limit'}
		<div class="limit" role="group" aria-label={i18n.t('chat.statusLimit')}>
			<div>{i18n.t('call.limitTitle', { count: running.rounds - 1 })}</div>
			<div class="inline-actions">
				<Button size="sm" variant="primary" onclick={() => chat.decideLimit('more')}>{i18n.t('call.limitMore', { count: tools.settings.behavior.max_rounds })}</Button>
				<Button size="sm" onclick={() => chat.decideLimit('answer')}>{i18n.t('call.limitAnswer')}</Button>
			</div>
		</div>
	{/if}
	{#if !writing && finish === 'error'}
		<div class="note err"><Icon name="alert" />{i18n.t('chat.failed')}<LinkButton onclick={details}>{i18n.t('chat.details')}</LinkButton></div>
	{/if}
	{#if showCard && timings}
		<div class={['engine-card', !last && !settings.statsOnAll && 'on-hover']} role="group" aria-label={i18n.t('chat.engineCard')}>
			{#if timings.predicted_per_second !== undefined}{@render stat('chat.ecSpeed', formatNumber(i18n.locale, timings.predicted_per_second, 1, 1), 'bolt', 'chat.ecSpeedTitle')}{/if}
			{#if settings.stats === 'full'}
				<LevelGate min="advanced">
					{#if firstToken !== undefined}{@render stat('chat.ecFirst', seconds(firstToken), 'clock', 'chat.ecFirstTitle')}{/if}
					{#if cache}{@render stat('chat.ecCache', `${Math.round((cache.cached / cache.total) * 100)}%`, 'db', 'chat.ecCacheTitle', cache)}{/if}
					{#if moe && timings.drive_bytes !== undefined}{@render stat('chat.ecDrive', formatBytes(i18n.locale, timings.drive_bytes), 'drive', 'chat.ecDriveTitle')}{/if}
				</LevelGate>
				<LevelGate min="developer">
					{#if moe && timings.expert_hit_rate !== undefined}{@render stat('chat.ecExperts', `${Math.round(timings.expert_hit_rate * 100)}%`, 'layers', 'chat.ecExpertsTitle')}{/if}
				</LevelGate>
			{/if}
			{#if timings.predicted_n}<span class="ec" {...tip(i18n.t('chat.ecTokensTitle'))}><Icon name="lines" />{i18n.t('chat.ecTokens', { count: timings.predicted_n })}</span>{/if}
			{#if answer.last.chosen_over}<span class="ec"><Icon name="columns" />{#each translateParts(i18n.locale, 'compare.chosenOver', { model: answer.last.chosen_over }) as part, index (index)}{#if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</span>{/if}
			{#if finish === 'aborted'}<span class="ec warn"><Icon name="stop" />{i18n.t('chat.stopped')}</span>{/if}
			{#if finish === 'length'}<span class="ec warn"><Icon name="alert" />{i18n.t('chat.cut')}</span>{/if}
		</div>
	{:else if !writing && finish === 'aborted'}
		<div class="engine-card"><span class="ec warn"><Icon name="stop" />{i18n.t('chat.stopped')}</span></div>
	{:else if wrote && settings.stats !== 'hidden' && finish !== 'error'}
		<div class="card-place"></div>
	{/if}
	{#if rounds.length > 1}
		<LevelGate min="advanced">
			<ul class="rounds" aria-label={i18n.t('call.rounds')}>
				{#each rounds as round (round.number)}
					<li><b>{i18n.t('call.round', { number: round.number })}</b><span>{i18n.t('call.roundWrite', { seconds: seconds(round.writeMs) })}</span>{#if round.tokens}<span>{i18n.t('call.roundTokens', { count: round.tokens })}</span>{/if}{#if round.toolMs}<span>{i18n.t('call.roundTools', { seconds: seconds(round.toolMs) })}</span>{/if}</li>
				{/each}
			</ul>
		</LevelGate>
	{/if}
	{#if !writing && !editing}
		<div class="msg-tools">
			<IconButton size="sm" icon={chat.copied === answer.id ? 'check' : 'copy'} class={chat.copied === answer.id ? 'copied' : ''} label={i18n.t('chat.copy')} onclick={() => void copy()} />
			<IconButton size="sm" icon="refresh" label={i18n.t('chat.regenerate')} disabled={busy} onclick={() => void chat.regenerate(answer.id)} />
			<IconButton size="sm" icon="branch" label={i18n.t('chat.fork')} disabled={branching} onclick={() => void branch()} />
			<LevelGate min="advanced"><IconButton size="sm" icon="edit" label={i18n.t('chat.edit')} disabled={busy} onclick={() => (editing = true)} /></LevelGate>
			{#if settings.rawSwitch}<IconButton size="sm" icon="code" label={raw ? i18n.t('chat.rendered') : i18n.t('chat.raw')} pressed={raw} onclick={() => (raw = !raw)} />{/if}
			{#if cut && settings.continueButton}<button class="continue" disabled={busy} {...tip(i18n.t('chat.continueHint'))} onclick={() => void chat.continueAnswer(answer.last.id)}><Icon name="next" flip />{i18n.t('chat.continue')}</button>{/if}
			{#if versions.length > 1}<VersionNav index={versions.indexOf(answer.id)} count={versions.length} disabled={busy} onStep={(step) => chat.showVersion(answer.id, step)} />{/if}
		</div>
	{:else if writing}
		<div class="tools-place"></div>
	{/if}
</div>
{/snippet}
<MenuItem icon="copy" onSelect={() => void copy()}>{i18n.t('chat.copy')}</MenuItem>
<MenuItem icon="refresh" disabled={busy} onSelect={() => void chat.regenerate(answer.id)}>{i18n.t('chat.regenerate')}</MenuItem>
<MenuItem icon="branch" onSelect={() => void branch()}>{i18n.t('chat.fork')}</MenuItem>
{#if cut && settings.continueButton}<MenuItem icon="next" disabled={busy} onSelect={() => void chat.continueAnswer(answer.last.id)}>{i18n.t('chat.continue')}</MenuItem>{/if}
{#if level.atLeast('advanced')}<MenuItem icon="edit" disabled={busy} onSelect={() => (editing = true)}>{i18n.t('chat.edit')}</MenuItem>{/if}
{#if settings.rawSwitch}<MenuItem icon="code" onSelect={() => (raw = !raw)}>{raw ? i18n.t('chat.rendered') : i18n.t('chat.raw')}</MenuItem>{/if}
</ContextMenu>

<style>
	.msg-ai { line-height: 1.8; min-width: 0; }
	/* The question at the top of the list, and this answer over the rest of it (MessageList). Of a very long question the end shows. */
	.msg-ai.roomy { min-height: calc(100cqh - min(var(--asked, 0px), 40cqh) - 24px); }
	.limit { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 12px; padding: 10px 12px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); font-size: 13px; }
	.mid { margin: 14px 0; }
	.rounds { display: grid; gap: 2px; margin: 6px 0 0; padding: 0; list-style: none; font-size: 12px; color: var(--text-2); }
	.rounds li { display: flex; flex-wrap: wrap; gap: 0 12px; }
	.rounds b { color: var(--text); font-weight: 600; }
	.note { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-top: 6px; }
	.note.err, .note.err :global(svg.i) { color: var(--danger); }
	.engine-card { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; font-size: 13px; color: var(--text-2); margin-top: 4px; }
	.engine-card.on-hover { opacity: 0; transition: opacity var(--m-fast); }
	.msg-ai:hover .engine-card.on-hover, .msg-ai:focus-within .engine-card.on-hover { opacity: 1; }
	.ec { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
	.ec :global(svg.i) { width: 14px; height: 14px; }
	.ec :global(b) { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.ec.warn { color: var(--warning); }
	.msg-tools { display: flex; align-items: center; gap: 2px; margin-top: 6px; }
	/* One line of the numbers, and the buttons. */
	.card-place { height: calc(13px * 1.8); margin-top: 4px; }
	.tools-place { height: var(--h-s); margin-top: 6px; }
	.wrote :is(.engine-card:not(.on-hover), .msg-tools) { animation: shown var(--m-base) var(--ease); }
	@keyframes shown { from { opacity: 0; } }
	.continue { display: inline-flex; align-items: center; gap: 4px; height: var(--h-s); padding-inline: 10px; border-radius: var(--r-s); font-size: 13px; font-weight: 600; color: var(--accent); }
	.continue:hover { background: var(--fill-hover); }
	.continue :global(svg.i) { width: 15px; height: 15px; }
	.continue:disabled { opacity: .5; cursor: default; }
</style>
