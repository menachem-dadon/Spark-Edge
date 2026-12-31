<script lang="ts">
	import type { LibraryModel, ModelMetrics, ModelProfileState, RuntimeModel, RuntimeStatus } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import OneOf from '$lib/design-system/components/OneOf.svelte';
	import { fold } from '$lib/design-system/motion';
	import { tip } from '$lib/design-system/tip';
	import { formatBytes, formatNumber, formatRate } from '$lib/format';
	import { localeInfo } from '$lib/i18n';
	import { loadFraction, loadTime } from '$lib/state/engine';
	import '$lib/i18n/messages/he-help';
	import { useI18n } from '$lib/state/ui-scope';
	import { isMoe, libraryFit, type Fit } from './fit';
	import { fitIcon, fitText, memoryWords } from './fit-words';
	import { failureMessage, isLoaded, loadSteps, type LoadStep } from './model-info';
	import MemoryBar from './MemoryBar.svelte';
	import { contextLabel } from './profile';

	interface Props {
		model: LibraryModel;
		runtime: RuntimeModel | undefined;
		status: RuntimeStatus | 'failed';
		metrics: ModelMetrics | undefined;
		settings: ModelProfileState | null;
		memoryBytes: number;
		engine: string;
		// When this page saw the load end, and how long it took.
		loadedAt: number;
		loadSeconds: number;
		onCancel: () => void;
		onLoad: () => void;
		onUnload: () => void;
		onRecover: (how: 'careful' | 'known-good') => void;
	}

	let { model, runtime, status, metrics, settings, memoryBytes, engine, loadedAt, loadSeconds, onCancel, onLoad, onUnload, onRecover }: Props = $props();
	const i18n = useI18n();
	const MIB = 1024 * 1024;

	const loaded = $derived(isLoaded(status));
	const moe = $derived(isMoe(model));
	const progress = $derived(runtime?.status.progress);
	const fraction = $derived(loadFraction(runtime?.status));
	const steps = $derived(loadSteps(progress, moe));
	const stepText: Record<LoadStep, 'step.metadata' | 'step.allocate' | 'step.weights' | 'step.experts' | 'step.extras' | 'step.warmup'> = {
		metadata: 'step.metadata',
		allocate: 'step.allocate',
		weights: 'step.weights',
		experts: 'step.experts',
		extras: 'step.extras',
		warmup: 'step.warmup'
	};

	const time = $derived(loadTime({ elapsed: runtime?.status.elapsed_s, left: runtime?.status.left_s }, i18n.t));

	const fit = $derived(libraryFit(model, memoryBytes, { metrics, vramBytes: (settings?.profile.gpu_expert_cache_mib ?? 0) * MIB }));
	const verdictText: Record<Fit, 'side.verdictOk' | 'side.verdictTight' | 'side.verdictSsd' | 'side.verdictNone'> = { ok: 'side.verdictOk', tight: 'side.verdictTight', ssd: 'side.verdictSsd', none: 'side.verdictNone' };
	const verdict = $derived(fit.why === 'fixed' ? 'side.verdictFixed' : fit.why === 'slow' ? 'side.verdictSlow' : verdictText[fit.fit]);

	const context = $derived(settings?.applied_profile?.ctx_size ?? settings?.recommendation.ctx_size ?? 0);
	const paging = $derived(metrics?.paging);
	let whyOpen = $state(false);
	let logOpen = $state(false);
	// The card of a load is the tallest one. Its height stays after the load, because a page that gets shorter would jump under a user
	// who is at its end.
	let height = $state(0);
	let kept = $state({ model: '', height: 0 });
	$effect(() => {
		const tallest = kept.model === model.id ? kept.height : 0;
		if (status === 'loading' && height > tallest) kept = { model: model.id, height };
	});
	const failure = $derived(status === 'failed' ? runtime?.sparkmoe?.failure : undefined);
	const crashes = $derived(runtime?.sparkmoe?.crashes);
	const crashed = $derived(status === 'failed' && (failure?.crashed || !!crashes));
	const reason = $derived.by(() => {
		if (status !== 'failed') return '';
		const message = failureMessage(failure, crashes);
		return i18n.t(message.key, message.params);
	});

	const loadedText = $derived.by(() => {
		if (!loadedAt) return '';
		const tag = localeInfo[i18n.locale].tag;
		const time = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' }).format(new Date(loadedAt));
		return loadSeconds > 0 ? i18n.t('side.loadedValue', { time, seconds: formatNumber(i18n.locale, loadSeconds) }) : i18n.t('downloads.today', { time });
	});
</script>

<div class="side" bind:offsetHeight={height} style:min-height={kept.model === model.id && kept.height ? `${kept.height}px` : undefined}>
	<div class="card fit-card">
		<h3><OneOf texts={[i18n.t('side.fit'), i18n.t('side.fitNow')]} shown={loaded ? 1 : 0} /> <Help name={i18n.t(loaded ? 'side.fitNow' : 'side.fit')} text={i18n.t(model.need?.measured ? 'side.measured' : 'side.estimated')} /></h3>
		<MemoryBar {fit} now={loaded ? 1 : status === 'loading' ? fraction : 0} large />
		<div class={['verdict', fit.fit]}><Icon name={fitIcon[fit.fit]} /><div><b>{i18n.t(fitText[fit.fit])}{#if fit.why}: {memoryWords(fit, i18n.locale, i18n.t)}{/if}.</b> {i18n.t(verdict)}</div></div>
	</div>

	<!-- The state of the model is the last card and changes in its place, so what is above it stays when a load starts and ends. -->
	<div class={['card', status === 'loading' && 'loading']} aria-live={status === 'loading' ? 'polite' : undefined}>
		{#if status === 'loading'}
			<h3>{i18n.t('side.loading')}</h3>
			<div class="progress" role="progressbar" aria-label={i18n.t('side.loading')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}><Fill value={fraction} /></div>
			<div class="prog-meta"><span>{Math.round(fraction * 100)}%</span><span>{time}</span></div>
			<Hive rings={2} size={12} gap={2.2} width={150} height={132} lit={fraction} />
			<ol class="stages">
				{#each steps as step (step.step)}
					<li class={step.state}><span class="st"><Icon name="check" /></span>{i18n.t(stepText[step.step])}<span class="pct">{step.percent !== undefined ? `${step.percent}%` : ''}</span></li>
				{/each}
			</ol>
			<Button block class="cancel" onclick={onCancel}>{i18n.t('common.cancel')}</Button>
		{:else if loaded}
			<h3><span class="live-dot"></span>{i18n.t('side.loaded')}</h3>
			<div class="kv">
				{#if loadedText}<div><span class="k">{i18n.t('side.loadedAt')}</span><span>{loadedText}</span></div>{/if}
				{#if context}<div><span class="k">{i18n.t('row.context')}</span><span><bdi>{contextLabel(context)}</bdi></span></div>{/if}
				{#if paging?.enabled}
					<LevelGate min="advanced"><div><span class="k">{i18n.t('side.cacheRow')}</span><span><bdi>{formatBytes(i18n.locale, paging.cache_committed_bytes)}</bdi> · {i18n.t('side.hits', { hits: Math.round(paging.cache_hit_rate * 100) })}</span></div></LevelGate>
				{/if}
				{#if engine}<LevelGate min="advanced"><div><span class="k">{i18n.t('side.engineRow')}</span><span><bdi>{engine}</bdi></span></div></LevelGate>{/if}
			</div>
			{#if runtime?.sparkmoe?.careful}
				<div class="why" data-careful>{i18n.t('side.carefulNow')}{#if !model.purpose}{' '}<LinkButton onclick={onLoad}>{i18n.t('side.loadNormal')}</LinkButton>{/if}</div>
			{/if}
			<LinkButton class="why-btn" iconEnd="down" aria-expanded={whyOpen} aria-controls="why-box" onclick={() => (whyOpen = !whyOpen)}>{i18n.t('side.why')}</LinkButton>
			{#if whyOpen}
				<div class="why" id="why-box" transition:fold>
					{#if moe && paging?.enabled}
						{i18n.t('side.whyText', { miss: Math.round((1 - paging.cache_hit_rate) * 100), rate: formatRate(i18n.locale, metrics?.drive_bytes_per_second ?? 0) })}
					{:else}
						{i18n.t('side.whyDense')}
					{/if}
				</div>
			{/if}
			<div class="mrow-actions start"><Button size="sm" icon="power" onclick={onUnload}>{i18n.t('side.unload')}</Button></div>
		{:else}
			<h3>{i18n.t(crashed ? 'side.crashed' : status === 'failed' ? 'side.failed' : 'side.notLoaded')}</h3>
			{#if status === 'failed'}
				<p class="reason" data-failure={failure?.code ?? 'other'}>{reason}</p>
				{#if failure?.lines.length}
					<LinkButton class="why-btn" iconEnd="down" aria-expanded={logOpen} aria-controls="failure-log" onclick={() => (logOpen = !logOpen)}>{i18n.t('failure.details')}</LinkButton>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					{#if logOpen}<pre class="failure-log" id="failure-log" dir="ltr" aria-label={i18n.t('failure.log')} tabindex="0" transition:fold>{failure.lines.join('\n')}</pre>{/if}
				{/if}
			{:else}
				<p class="muted off">{#if model.purpose}{i18n.t(model.purpose === 'rerank' ? 'model.rerankHint' : 'model.embeddingHint')} {i18n.t('side.purposeBody')}{:else}{i18n.t('side.offBody')}{/if}</p>
			{/if}
			{#if !model.purpose}
				<div class="mrow-actions start">
					<Button size="sm" icon="power" disabled={!model.available} onclick={onLoad}>{i18n.t('side.loadNow')}</Button>
					{#if crashed}<Button size="sm" disabled={!model.available} {...tip(i18n.t('side.carefulHint'))} onclick={() => onRecover('careful')}>{i18n.t('side.careful')}</Button>{/if}
					{#if crashed && crashes?.known_good}<Button size="sm" disabled={!model.available} {...tip(i18n.t('side.knownGoodHint'))} onclick={() => onRecover('known-good')}>{i18n.t('side.knownGood')}</Button>{/if}
				</div>
				{#if crashed}<p class="muted basis">{i18n.t('side.carefulHint')}{#if crashes?.known_good}{' '}{i18n.t('side.knownGoodHint')}{/if}</p>{/if}
			{/if}
		{/if}
	</div>
</div>

<style>
	.side { display: grid; align-content: start; gap: 16px; }
	.loading :global(.hive) { display: block; margin: 16px auto 14px; }
	.loading :global(.cancel) { margin-top: 14px; }
	.stages { list-style: none; margin: 0; padding: 0; display: grid; gap: 9px; font-size: 13px; }
	.stages li { display: flex; align-items: center; gap: 10px; color: var(--text-2); }
	.stages .st { width: 18px; height: 18px; border-radius: 50%; --corner: round; border: 1.5px solid var(--border); display: grid; place-items: center; flex: none; }
	.stages .st :global(svg.i) { width: 12px; height: 12px; stroke-width: 2.5; display: none; }
	.stages li.done { color: var(--text); }
	.stages li.done .st { background: var(--success); border-color: var(--success); color: var(--surface); }
	.stages li.done .st :global(svg.i) { display: block; }
	.stages li.now { color: var(--text); font-weight: 600; }
	.stages li.now .st { border-color: var(--accent); border-top-color: transparent; animation: spin .9s linear infinite; }
	.stages li .pct { margin-inline-start: auto; font-variant-numeric: tabular-nums; color: var(--text-2); font-weight: 400; }
	@keyframes spin { to { rotate: 360deg; } }
	.verdict { display: flex; gap: 10px; padding: 12px; border-radius: var(--r-s); background: var(--brand-soft); margin-top: 14px; font-size: 13px; line-height: 1.65; }
	.verdict :global(svg.i) { color: var(--brand); margin-top: 2px; flex: none; }
	.verdict.ok { background: var(--success-soft); }
	.verdict.ok :global(svg.i) { color: var(--success); }
	.verdict.tight { background: var(--warning-soft); }
	.verdict.tight :global(svg.i) { color: var(--warning); }
	.verdict.none { background: var(--danger-soft); }
	.verdict.none :global(svg.i) { color: var(--danger); }
	.basis { font-size: 12px; margin: 10px 0 0; }
	.kv { display: grid; gap: 8px; font-size: 13px; }
	.kv div { display: flex; justify-content: space-between; gap: 12px; }
	.k { color: var(--text-2); }
	.card :global(.why-btn) { margin-top: 12px; }
	.why { margin-top: 12px; padding: 12px; border-radius: var(--r-s); background: var(--inner); border: 1px solid transparent; font-size: 13px; line-height: 1.7; }
	.start { justify-content: flex-start; margin-top: 14px; }
	.off { font-size: 13px; line-height: 1.65; margin: 0; }
	.reason { font-size: 13px; line-height: 1.65; margin: 0; color: var(--text); }
	.failure-log { margin-block: 12px 0; margin-inline: 0; padding: 10px 12px; max-height: 240px; overflow: auto; border-radius: var(--r-s); background: var(--inner); border: 1px solid transparent; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; text-align: start; }
</style>
