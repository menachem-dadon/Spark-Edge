<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { runtimeStatus, speedOf } from '$lib/features/models/model-info';
	import { callLabel } from '$lib/features/tools/messages';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { formatNumber } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat, type Running } from './chat.svelte';
	import type { ChatMessage } from './types';

	// The honest line above the message box (3.29): what the engine does now (loading the model, reading the
	// message, thinking, writing, running a tool). Between answers it is empty and keeps its room.
	interface Props {
		running: Running | undefined;
		model: string;
		last: ChatMessage | undefined;
	}

	let { running, model, last }: Props = $props();
	const live = useLive();
	const tools = useTools();
	const i18n = useI18n();
	const chat = useChat();

	const runtime = $derived(live.models.find((entry) => entry.id === (running?.model ?? model)));
	const loading = $derived(runtimeStatus(live.models, running?.model ?? model) === 'loading' || (running !== undefined && chat.asked === running.model));
	const standby = $derived(live.library?.models.find((entry) => entry.id === chat.standby)?.display_name ?? chat.standby);
	const name = $derived(live.library?.models.find((entry) => entry.id === (running?.model ?? model))?.display_name ?? model);
	// Its words come one after another, on the screen or beside the button of the thinking.
	const flows = $derived(running?.phase === 'thinking' || running?.phase === 'writing');
	const speed = $derived(speedOf(live.metrics?.models[running?.model ?? model]));
	type View = { icon: 'file' | 'models' | 'shield' | 'dot'; key: MessageKey; params: Params; progress?: number; phase: MessageKey };
	const view = $derived.by((): View | null => {
		if (running) {
			if (running.phase === 'approval') return { icon: 'shield', key: 'chat.statusApproval', params: {}, phase: 'chat.statusApproval' };
			if (running.phase === 'limit') return { icon: 'shield', key: 'chat.statusLimit', params: {}, phase: 'chat.statusLimit' };
			if (running.phase === 'tools') {
				const entry = tools.all.find((item) => item.name === running.tool);
				return { icon: 'dot', key: 'chat.statusTools', params: { name: callLabel(entry ?? { name: running.tool }, false, i18n.t) }, phase: 'chat.phaseTools' };
			}
			if (running.phase === 'compacting') {
				const phase = 'compact.phase';
				if (running.parts > 1) return { icon: 'file', key: 'compact.part', params: { part: running.part, parts: running.parts }, progress: (running.part - 1 + running.progress * 0.8) / running.parts, phase };
				if (running.tokens > 0) return { icon: 'dot', key: 'compact.writing', params: { tokens: running.tokens }, phase };
				if (running.total > 0) return { icon: 'file', key: 'compact.reading', params: { done: running.done, total: running.total }, progress: running.progress, phase };
				return { icon: 'dot', key: phase, params: {}, phase };
			}
			if (loading && running.phase === 'waiting') {
				const percent = Math.round(loadFraction(runtime?.status) * 100);
				return { icon: 'models', key: 'chat.statusLoading', params: { model: name, percent }, progress: percent / 100, phase: 'chat.phaseLoading' };
			}
			if (running.phase === 'reading') {
				return running.total > 0
					? { icon: 'file', key: 'chat.statusReading', params: { done: running.done, total: running.total }, progress: running.progress, phase: 'chat.phaseReading' }
					: { icon: 'file', key: 'chat.phaseReading', params: {}, phase: 'chat.phaseReading' };
			}
			if (running.phase === 'thinking' || running.phase === 'writing') {
				const thinking = running.phase === 'thinking';
				const phase = thinking ? 'chat.thinking' : 'chat.phaseWriting';
				return speed
					? { icon: 'dot', key: thinking ? 'chat.statusThinking' : 'chat.statusWriting', params: { speed: formatNumber(i18n.locale, speed), tokens: running.tokens }, phase }
					: { icon: 'dot', key: thinking ? 'chat.statusThinkingNoSpeed' : 'chat.statusWritingNoSpeed', params: { tokens: running.tokens }, phase };
			}
			return { icon: 'dot', key: running.resumed ? 'chat.statusResumed' : 'chat.statusWaiting', params: {}, phase: running.resumed ? 'chat.statusResumed' : 'chat.statusWaiting' };
		}
		// The one model that a message loads by itself is named before the message is sent.
		if (standby) return { icon: 'models', key: 'chat.standby', params: { model: standby }, phase: 'chat.standby' };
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
</script>

<div class="gen-status">
	<span class="sr-only" role="status">{spoken}</span>
	{#if view}
		<span class="line" aria-hidden={running ? 'true' : undefined}>
			{#if view.icon === 'dot'}<span class={['gen-dot', flows && 'still']}></span>{:else}<Icon name={view.icon} class="gs-ico" />{/if}
			<span>{#each translateParts(i18n.locale, view.key, view.params) as part, index (index)}{#if part.param && part.param !== 'model'}<b>{part.text}</b>{:else if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</span>
			{#if view.progress !== undefined}<span class="mini-progress"><i style:width="{Math.round(view.progress * 100)}%"></i></span>{/if}
		</span>
	{/if}
</div>

<style>
	.gen-status { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-2); padding: 0 10px 8px; min-height: 26px; }
	.line { display: contents; }
	.gen-status :global(b) { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.mini-progress { width: 90px; height: 4px; border-radius: 999px; background: var(--surface-2); overflow: hidden; flex: none; }
	.mini-progress i { display: block; height: 100%; width: 0; background: var(--accent); border-radius: inherit; transition: width .2s linear; }
	.gen-status :global(.gs-ico) { width: 16px; height: 16px; color: var(--accent); }
</style>
