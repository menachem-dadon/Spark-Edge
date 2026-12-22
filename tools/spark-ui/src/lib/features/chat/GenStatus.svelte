<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { runtimeStatus, speedOf } from '$lib/features/models/model-info';
	import { callLabel } from '$lib/features/tools/messages';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { formatNumber } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat, type Running } from './chat.svelte';
	import { focusComposer } from './focus';
	import type { ChatMessage } from './types';

	// The honest line above the message box (3.29): what the engine does now (loading the model, reading the
	// message, thinking, writing, running a tool) and, between answers, how much of the context the conversation takes.
	interface Props {
		running: Running | undefined;
		model: string;
		contextSize: number;
		last: ChatMessage | undefined;
	}

	let { running, model, contextSize, last }: Props = $props();
	const live = useLive();
	const tools = useTools();
	const i18n = useI18n();
	const chat = useChat();
	const toast = useToast();

	// A clock for the thinking time.
	let now = $state(Date.now());
	$effect(() => {
		if (running?.phase !== 'thinking') return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 500);
		return () => clearInterval(timer);
	});

	const runtime = $derived(live.models.find((entry) => entry.id === (running?.model ?? model)));
	const loading = $derived(runtimeStatus(live.models, running?.model ?? model) === 'loading' || (running !== undefined && chat.asked === running.model));
	const standby = $derived(live.library?.models.find((entry) => entry.id === chat.standby)?.display_name ?? chat.standby);
	const name = $derived(live.library?.models.find((entry) => entry.id === (running?.model ?? model))?.display_name ?? model);
	const speed = $derived(speedOf(live.metrics?.models[running?.model ?? model]));
	const used = $derived.by(() => {
		const timings = last?.timings;
		if (!timings) return 0;
		return (timings.prompt_n ?? 0) + (timings.cache_n ?? 0) + (timings.predicted_n ?? 0);
	});
	const thinkingSeconds = $derived(running?.thinkingSince !== undefined ? Math.max(0, Math.floor((now - running.thinkingSince) / 1000)) : 0);

	type View = { icon: 'file' | 'models' | 'shield' | 'dot' | 'none'; key: MessageKey; params: Params; progress?: number; warn?: boolean; phase: MessageKey };
	const view = $derived.by((): View | null => {
		if (running) {
			if (running.phase === 'approval') return { icon: 'shield', key: 'chat.statusApproval', params: {}, phase: 'chat.statusApproval' };
			if (running.phase === 'limit') return { icon: 'shield', key: 'chat.statusLimit', params: {}, phase: 'chat.statusLimit' };
			if (running.phase === 'tools') {
				const entry = tools.all.find((item) => item.name === running.tool);
				return { icon: 'dot', key: 'chat.statusTools', params: { name: callLabel(entry ?? { name: running.tool }, false, i18n.t) }, phase: 'chat.phaseTools' };
			}
			if (loading && running.phase === 'waiting') {
				const percent = Math.round(loadFraction(runtime?.status.progress) * 100);
				return { icon: 'models', key: 'chat.statusLoading', params: { model: name, percent }, progress: percent / 100, phase: 'chat.phaseLoading' };
			}
			if (running.phase === 'reading') {
				return running.total > 0
					? { icon: 'file', key: 'chat.statusReading', params: { done: running.done, total: running.total }, progress: running.progress, phase: 'chat.phaseReading' }
					: { icon: 'file', key: 'chat.phaseReading', params: {}, phase: 'chat.phaseReading' };
			}
			if (running.phase === 'thinking') return { icon: 'dot', key: 'chat.statusThinking', params: { seconds: thinkingSeconds }, phase: 'chat.thinking' };
			if (running.phase === 'writing') {
				return speed
					? { icon: 'dot', key: 'chat.statusWriting', params: { speed: formatNumber(i18n.locale, speed), tokens: running.tokens }, phase: 'chat.phaseWriting' }
					: { icon: 'dot', key: 'chat.statusWritingNoSpeed', params: { tokens: running.tokens }, phase: 'chat.phaseWriting' };
			}
			return { icon: 'dot', key: running.resumed ? 'chat.statusResumed' : 'chat.statusWaiting', params: {}, phase: running.resumed ? 'chat.statusResumed' : 'chat.statusWaiting' };
		}
		// The one model that a message loads by itself is named before the message is sent.
		if (standby) return { icon: 'models', key: 'chat.standby', params: { model: standby }, phase: 'chat.standby' };
		if (used > 0 && contextSize > 0) {
			const full = used / contextSize > 0.85;
			const format = (value: number) => (value >= 1000 ? `${formatNumber(i18n.locale, value / 1000)}K` : String(value));
			return { icon: 'none', key: full ? 'chat.statusContextFull' : 'chat.statusContext', params: { used: format(used), total: format(contextSize) }, progress: Math.min(1, used / contextSize), warn: full, phase: 'chat.statusContext' };
		}
		return null;
	});
	// When an answer of this conversation ends, screen readers hear it once: the list itself stays quiet while it is written.
	let ended = $state(false);
	let answer = '';
	$effect(() => {
		const id = running?.message ?? '';
		ended = !id && answer !== '' && last?.id === answer;
		answer = id;
	});
	// Screen readers hear the phase when it changes, not every number in it.
	const spoken = $derived(view && running ? i18n.t(view.phase, view.phase === view.key ? view.params : {}) : ended ? i18n.t('chat.answerDone') : '');
	let ending = $state(false);

	$effect.pre(() => {
		if (running?.phase !== 'thinking' && document.activeElement?.closest('[data-end-thinking]')) focusComposer();
	});

	async function endThinking() {
		const target = running;
		ending = true;
		try {
			if (!(await chat.endThinking()) && running === target && running?.phase === 'thinking') toast.show(i18n.t('chat.thinkingEndFailed'), { tone: 'error' });
		} finally {
			ending = false;
		}
	}
</script>

<div class="gen-status">
	<span class="sr-only" role="status">{spoken}</span>
	{#if view}
		<span class="line" aria-hidden={running ? 'true' : undefined}>
			{#if view.icon === 'dot'}<span class="gen-dot"></span>{:else if view.icon !== 'none'}<Icon name={view.icon} class="gs-ico" />{/if}
			<span>{#each translateParts(i18n.locale, view.key, view.params) as part, index (index)}{#if part.param && part.param !== 'model'}<b>{part.text}</b>{:else if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</span>
			{#if view.progress !== undefined}<span class={['mini-progress', view.warn && 'warn']}><i style:width="{Math.round(view.progress * 100)}%"></i></span>{/if}
		</span>
	{/if}
	{#if running?.phase === 'thinking'}
		<span data-end-thinking><LinkButton aria-disabled={ending} onclick={() => { if (!ending) void endThinking(); }}>{i18n.t('chat.thinkingEnd')}</LinkButton></span>
	{/if}
</div>

<style>
	.gen-status { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-2); padding: 0 10px 8px; min-height: 26px; }
	.line { display: contents; }
	.gen-status :global(b) { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.mini-progress { width: 90px; height: 4px; border-radius: 999px; background: var(--surface-2); overflow: hidden; flex: none; }
	.mini-progress i { display: block; height: 100%; width: 0; background: var(--accent); border-radius: inherit; transition: width .2s linear; }
	.mini-progress.warn i { background: var(--warning); }
	.gen-status :global(.gs-ico) { width: 16px; height: 16px; color: var(--accent); }
</style>
