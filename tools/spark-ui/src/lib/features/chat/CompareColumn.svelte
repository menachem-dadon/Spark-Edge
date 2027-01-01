<script lang="ts">
	import { untrack } from 'svelte';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { tip } from '$lib/design-system/tip';
	import { isMoe } from '$lib/features/models/fit';
	import { failureMessage } from '$lib/features/models/model-info';
	import { makerImage, userImage, vendorOf } from '$lib/features/models/vendors';
	import { formatBytes, formatNumber } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import AnswerPart from './AnswerPart.svelte';
	import { LOAD_FAILED, NO_CONTEXT, type Comparison, type Side } from './compare.svelte';
	import type { ChatSettings } from './settings';

	// One model of a comparison: its name, what it does now, its answer, and the numbers under it.
	interface Props {
		comparison: Comparison;
		side: Side;
		other: Side;
		index: number;
		models: readonly LibraryModel[];
		settings: ChatSettings;
		// The comparison ends now.
		leaving: boolean;
		onPick: () => void;
	}

	let { comparison, side, other, index, models, settings, leaving, onPick }: Props = $props();
	const live = useLive();
	const i18n = useI18n();
	let body = $state<HTMLElement | null>(null);

	const entry = $derived(live.library?.models.find((model) => model.id === side.model));
	const nameOf = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const options = $derived([...(side.model ? [] : [{ value: '', label: i18n.t('compare.choose') }]), ...[...models].filter((model) => model.id !== other.model).sort((a, b) => a.display_name.localeCompare(b.display_name)).map((model) => ({ value: model.id, label: model.display_name }))]);
	const path = $derived(comparison.path(side));
	const answer = $derived(path.at(-1)?.role === 'assistant' ? path.at(-1) : undefined);
	// The questions before the last one, with the answers of this model.
	const earlier = $derived(path.slice(0, -2));
	const runtime = $derived(live.models.find((model) => model.id === side.model));
	const loading = $derived(side.step === 'loading' || side.step === 'beside');
	const percent = $derived(Math.floor(loadFraction(runtime?.status) * 100));
	const waits = $derived(side.step === 'waiting' && other.step !== '');

	const status = $derived.by((): { key: MessageKey; params?: Params; css: string } | null => {
		if (side.step === 'waiting' || side.blocked) return { key: 'compare.waiting', css: 'pill-off' };
		if (loading) return { key: 'compare.loading', params: { percent }, css: 'pill-info' };
		if (side.running) return { key: side.running.phase === 'thinking' ? 'compare.thinking' : side.running.phase === 'writing' ? 'compare.writing' : 'compare.reading', css: 'pill-info' };
		if (!answer) return null;
		if (answer.finish === 'error') return { key: 'compare.failed', css: 'pill-miss' };
		if (answer.finish === 'stop' || answer.finish === 'length') return { key: 'compare.done', css: 'pill-live' };
		return answer.finish === 'aborted' ? { key: 'compare.stopped', css: 'pill-off' } : null;
	});
	const failure = $derived.by(() => {
		if (answer?.finish !== 'error') return '';
		if (answer.error === NO_CONTEXT) return i18n.t('compare.noContext', { model: nameOf(side.model) });
		if (answer.error !== LOAD_FAILED) return answer.error ?? '';
		const known = runtime?.sparkmoe?.failure;
		const reason = failureMessage(known);
		return i18n.t('compare.loadFailed', { model: nameOf(side.model) }) + (known ? ' ' + i18n.t(reason.key, reason.params) : '');
	});
	const ended = $derived(!comparison.running && answer !== undefined && Boolean(answer.finish));
	const timings = $derived(answer?.timings);
	const seconds = (ms: number) => formatNumber(i18n.locale, ms / 1000);
	const fit = $derived(comparison.fit);
	// The other model is still in memory, or leaves it for this one.
	const swaps = $derived(side.step === 'loading' && comparison.message(other.answer)?.finish !== 'error');

	// The last answer is in view when a question goes out. The text that grows does not move what the reader looks at.
	$effect(() => {
		void side.answer;
		untrack(() => body?.scrollTo({ top: 0 }));
	});
</script>

{#snippet stat(key: MessageKey, value: string, icon: 'bolt' | 'clock' | 'power' | 'drive', title: MessageKey)}
	<span class="ec" {...tip(i18n.t(title))}><Icon name={icon} />{#each translateParts(i18n.locale, key, { value }) as part, at (at)}{#if part.param}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
{/snippet}
{#snippet named(key: MessageKey, params: Params)}{#each translateParts(i18n.locale, key, params) as part, at (at)}{#if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}{/snippet}

<section class="cmp-col" aria-label={i18n.t(index === 0 ? 'compare.first' : 'compare.second')} data-side={index + 1}>
	<div class="cmp-head">
		<span class="hex-tile" aria-hidden="true">{#if entry}<VendorMark vendor={vendorOf(entry)} image={makerImage(entry)} custom={userImage(entry)} />{/if}</span>
		<Select class="cmp-model" {options} value={side.model} disabled={comparison.running || leaving} aria-label={i18n.t(index === 0 ? 'compare.modelFirst' : 'compare.modelSecond')} onchange={(model) => void comparison.choose(side, model)} />
		{#if status}<span class={['pill', status.css]} data-state={status.key.slice(8)}>{i18n.t(status.key, status.params)}</span>{/if}
		<!-- Screen readers hear the state when it changes, without the numbers in it. -->
		<span class="sr-only" role="status">{status ? i18n.t('compare.spoken', { model: nameOf(side.model), state: loading ? i18n.t('compare.loadingWord') : i18n.t(status.key, status.params) }) : ''}</span>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="cmp-body" bind:this={body} tabindex="0" role="region" aria-label={i18n.t('compare.answerOf', { model: nameOf(side.model) })}>
		{#if waits}
			<div class="cmp-wait"><Icon name="clock" /><span>{@render named('compare.queue', { second: nameOf(side.model), first: nameOf(other.model) })}</span></div>
			<div class="cmp-now">
				<Button size="sm" variant={fit?.fit === 'fits' ? 'primary' : undefined} disabled={!fit || fit.fit === 'none' || comparison.together} aria-describedby="cmp-fit" data-load-now onclick={() => (comparison.together = true)}>{i18n.t('compare.loadNow')}</Button>
				<span id="cmp-fit" data-fit={fit?.fit}>
					{#if comparison.together}{i18n.t('compare.soon')}
					{:else if !fit}{i18n.t('compare.checking')}
					{:else if fit.fit === 'fits'}{i18n.t('compare.fits', { free: formatBytes(i18n.locale, fit.free_mib * 1048576) })}
					{:else if fit.fit === 'tight'}{i18n.t('compare.tight')}
					{:else}{i18n.t('compare.noRoom', { missing: formatBytes(i18n.locale, fit.missing_mib * 1048576) })}{/if}
				</span>
			</div>
		{:else if side.blocked}
			<div class="cmp-wait"><Icon name="clock" /><span>{#if side.blocked.model}{@render named(side.blocked.name ? 'compare.blockedBy' : 'compare.blocked', { model: nameOf(side.blocked.model), name: side.blocked.name })}{:else}{i18n.t('compare.blockedLoad')}{/if}</span></div>
		{:else if loading}
			<div class="cmp-load">
				<span>{@render named(side.step === 'beside' ? 'compare.loadingBeside' : swaps ? 'compare.loadingSwap' : 'compare.loadingAlone', { model: nameOf(side.model), other: nameOf(other.model) })}</span>
				<div class="meter" aria-hidden="true"><Fill value={percent / 100} brief /></div>
			</div>
		{:else if !answer}
			<p class="no-answer">{@render named('compare.empty', { model: nameOf(side.model) || i18n.t('compare.thisModel') })}</p>
		{:else}
			<AnswerPart part={{ message: answer, results: [] }} {settings} running={side.running ?? undefined} raw={false} editing={false} followCode={false} beside={false} onEdited={() => undefined} />
			{#if failure}<div class="cmp-wait err" role="alert"><Icon name="alert" /><span dir="auto">{failure}</span></div>{/if}
			{#if ended && answer.finish === 'aborted' && !answer.content}<div class="cmp-wait"><Icon name="stop" /><span>{i18n.t('compare.notWritten')}</span></div>{/if}
		{/if}
		{#if earlier.length}
			<details class="earlier">
				<summary>{i18n.t('compare.earlier', { count: earlier.filter((message) => message.role === 'user').length })}</summary>
				{#each earlier as message (message.id)}
					{#if message.role === 'user'}<p class="asked" dir="auto">{message.content}</p>
					{:else}<AnswerPart part={{ message, results: [] }} {settings} running={undefined} raw={false} editing={false} followCode={false} beside={false} onEdited={() => undefined} />{/if}
				{/each}
			</details>
		{/if}
	</div>
	{#if ended && answer}
		<div class="cmp-foot">
			{#if timings && answer.finish !== 'error'}
				<div class="engine-card" role="group" aria-label={i18n.t('chat.engineCard')}>
					{#if timings.predicted_per_second !== undefined}{@render stat('chat.ecSpeed', formatNumber(i18n.locale, timings.predicted_per_second, 1, 1), 'bolt', 'chat.ecSpeedTitle')}{/if}
					{#if answer.first_token_ms !== undefined}{@render stat('chat.ecFirst', seconds(answer.first_token_ms), 'clock', 'chat.ecFirstTitle')}{/if}
					<LevelGate min="advanced">
						{#if answer.load_ms !== undefined}{@render stat('compare.ecLoad', seconds(answer.load_ms), 'power', 'compare.ecLoadTitle')}{/if}
						{#if timings.drive_bytes}{@render stat('chat.ecDrive', formatBytes(i18n.locale, timings.drive_bytes), 'drive', 'chat.ecDriveTitle')}{:else if timings.drive_bytes === 0 || (entry && !isMoe(entry))}<span class="ec"><Icon name="cpu" />{i18n.t('compare.ecMemory')}</span>{/if}
					</LevelGate>
				</div>
			{/if}
			<div class="cmp-acts">
				{#if answer.content && answer.finish !== 'error'}<Button size="sm" disabled={leaving} data-pick onclick={onPick}>{i18n.t('compare.pick')}</Button>{/if}
				{#if answer.finish === 'error' || answer.finish === 'aborted'}<Button size="sm" icon="refresh" disabled={leaving} data-retry onclick={() => void comparison.retry(side)}>{i18n.t('compare.retry')}</Button>{/if}
			</div>
		</div>
	{/if}
</section>

<style>
	.cmp-col { display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); overflow: hidden; }
	.cmp-head { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--border); background: transparent; }
	.cmp-head .hex-tile { width: 28px; height: 31px; font-size: 12px; flex: none; }
	.cmp-head :global(.cmp-model) { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; }
	.cmp-head :global(.cmp-model .field) { height: var(--h-m); min-width: 0; }
	.cmp-head .pill { flex: none; }
	.cmp-body { flex: 1; overflow: auto; padding-block: 14px; padding-inline: 16px calc(16px - var(--bar, 0px)); line-height: 1.8; font-size: calc(var(--fs-body) * var(--chat-scale) * .96); }
	.cmp-body:focus-visible { outline-offset: -3px; }
	.cmp-wait { display: flex; align-items: flex-start; gap: 8px; color: var(--text-2); font-size: 13px; line-height: 1.6; }
	.cmp-wait :global(svg.i) { width: 16px; height: 16px; margin-top: 3px; flex: none; }
	.cmp-wait.err, .cmp-wait.err :global(svg.i) { color: var(--danger); }
	.cmp-wait bdi, .cmp-load bdi { white-space: nowrap; }
	.cmp-now { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-top: 12px; font-size: 13px; line-height: 1.6; color: var(--text-2); }
	.cmp-now [data-fit="fits"] { color: var(--text); }
	.cmp-load { display: grid; gap: 8px; font-size: 13px; color: var(--text-2); }
	.no-answer { margin: 0; font-size: 13px; color: var(--text-2); }
	.earlier { margin-top: 16px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 13px; }
	.earlier summary { cursor: pointer; color: var(--text-2); }
	.earlier .asked { margin: 12px 0 6px; font-weight: 600; white-space: pre-wrap; }
	.cmp-foot { flex: none; display: grid; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--border); }
	.engine-card { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; font-size: 13px; color: var(--text-2); }
	.ec { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
	.ec :global(svg.i) { width: 14px; height: 14px; }
	.ec b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.cmp-acts { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
