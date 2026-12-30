<script lang="ts">
	import { api } from '$lib/api/client';
	import { firstOr } from '$lib/state/first-answers';
	import { describeError, errorText } from '$lib/api/errors';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { formatGigabytes, formatNumber, formatRate } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
	import { libraryFit } from '$lib/features/models/fit';
	import { failureMessage } from '$lib/features/models/model-info';
	import { engineView } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';

	const live = useLive();
	const i18n = useI18n();
	const level = useLevel();
	const toaster = useToast();
	let starting = $state(false);

	const view = $derived(
		engineView({
			online: live.connection === 'open',
			status: live.status,
			models: live.models,
			library: live.library?.models ?? [],
			metrics: live.metrics
		})
	);
	const hasModel = $derived(view.modelId !== undefined);
	const dot = $derived(view.state === 'loading' || view.state === 'reloading' ? 'busy' : view.state === 'recovering' ? 'busy' : view.state === 'failed' || view.state === 'safe' ? 'bad' : view.state === 'loaded' || view.state === 'generating' ? '' : 'off');
	// While a model loads: how much of it, in whole percent (wave UI-8.2). Nothing else moves in the strip.
	const percent = $derived(view.state === 'loading' || view.state === 'reloading' ? Math.floor((view.progress ?? 0) * 100) : undefined);
	const stateText = $derived.by(() => {
		switch (view.state) {
			case 'offline':
				return i18n.t('strip.offline');
			case 'starting':
				return i18n.t('strip.starting');
			case 'recovering':
				return i18n.t('strip.recovering');
			case 'draining':
				return i18n.t('strip.draining', { count: view.waiting ?? 0 });
			case 'safe':
				return i18n.t('strip.safe');
			case 'stopped':
				return i18n.t('strip.stopped');
			case 'idle':
				return i18n.t('strip.idle');
			case 'loading':
				return i18n.t('strip.loading', { percent: percent ?? 0 });
			case 'reloading':
				return i18n.t('strip.reloading', { percent: percent ?? 0 });
			case 'generating':
				return i18n.t('strip.generating');
			case 'failed':
				return i18n.t(view.failure?.crashed || view.crashes ? 'strip.crashed' : 'strip.failed');
			default:
				return i18n.t('strip.loaded');
		}
	});

	const reason = $derived.by(() => {
		if (view.state !== 'failed') return '';
		const message = failureMessage(view.failure, view.crashes);
		return i18n.t(message.key, message.params);
	});

	// Every number has a place of its own beside the model, as wide as its longest text. Without a value it dims and stays,
	// so its neighbors do not move.
	const NONE = '\u2013';
	const tier = $derived(view.tier && view.tier.ramBytes + view.tier.driveBytes > 0 ? view.tier : undefined);
	// Only a model that reads from the SSD has a division to show. Until the engine tells it, while the model loads and a moment after,
	// it is the one that is expected. So the numbers beside it move only once, when the name of the model comes.
	const active = $derived(view.state === 'loading' || view.state === 'reloading' || view.state === 'loaded' || view.state === 'generating');
	const waiting = $derived(active && !tier ? live.library?.models.find((model) => model.id === view.modelId) : undefined);
	const expected = $derived(waiting ? libraryFit(waiting, view.memoryTotalBytes ?? 0) : undefined);
	const through = $derived(tier?.throughDrive ? tier : expected && expected.driveBytes > 0 ? { ramBytes: expected.share * 100, driveBytes: (1 - expected.share) * 100 } : undefined);
	const inMemory = $derived(through ? Math.min(99, Math.max(1, Math.round((through.ramBytes / (through.ramBytes + through.driveBytes)) * 100))) : 100);
	const tierTip = $derived(!tier ? undefined : through ? i18n.t('mem.divided', { memory: inMemory, drive: 100 - inMemory }) : i18n.t('strip.allInMemory'));
	const memory = $derived(view.memoryTotalBytes ? formatGigabytes(i18n.locale, view.memoryTotalBytes) + 'GB' : '');
	const longest = (first: string, second: string) => (first.length > second.length ? first : second);

	// The state of a model has such a place too: the numbers after it stay while the model loads, waits and writes.
	const stateSize = $derived.by(() => {
		if (view.state === 'reloading') return i18n.t('strip.reloading', { percent: 100 });
		if (view.state !== 'loading' && view.state !== 'loaded' && view.state !== 'generating') return undefined;
		return longest(i18n.t('strip.loading', { percent: 100 }), longest(i18n.t('strip.loaded'), i18n.t('strip.generating')));
	});

	function parts(key: MessageKey, params: Params) {
		return translateParts(i18n.locale, key, params);
	}

	// The version of the program, at the end of the strip.
	let version = $state('');
	$effect(() => {
		if (version || live.connection !== 'open') return;
		firstOr('about').then(
			(about) => (version = about.version),
			() => undefined
		);
	});

	async function stopNow() {
		try {
			await api.drain('now');
		} catch (error) {
			toaster.show(errorText(describeError(error, i18n.locale)), { tone: 'error' });
		}
	}

	async function startServer() {
		starting = true;
		try {
			await api.startServer();
			toaster.say(i18n.t('strip.starting.toast'));
		} catch (error) {
			toaster.show(errorText(describeError(error, i18n.locale)), { tone: 'error' });
		} finally {
			starting = false;
		}
	}
</script>

{#snippet slot(name: string, icon: IconName, key: MessageKey, params: Params | false | '', widest: Params)}
	<span class={['es-item', !params && 'none']} data-strip={name} aria-hidden={!params || undefined}>
		<Icon name={icon} />
		<span class="fit" data-size={i18n.t(key, widest)}>{#if params}<span>{#each parts(key, params) as part, i (i)}{#if part.param && part.param !== 'total'}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>{:else}{NONE}{/if}</span>
	</span>
{/snippet}

<footer class="engine-strip" data-state={view.state} aria-label={i18n.t('strip.label')}>
	{#if percent !== undefined}
		<!-- A thin bar of one color along the top of the strip. The text next to the model says the same percent. -->
		<span class="strip-progress" role="progressbar" aria-label={stateText} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><Fill value={view.progress ?? 0} /></span>
	{/if}
	<span class="es-item" data-strip="state">
		{#if view.state === 'starting'}<span class="gen-dot" aria-hidden="true"></span>{:else}<span class={['live-dot', dot]} aria-hidden="true"></span>{/if}
		{#if hasModel}<b><bdi>{view.modelName}</bdi></b>{/if}
		<span class="text fit" data-size={stateSize}><span aria-live="polite">{stateText}</span></span>
		{#if reason}<span class="reason" data-strip="reason" {...tip(reason)}>{reason}</span>{/if}
		{#if view.otherLoaded > 0}<span class="more">{i18n.t('strip.more', { count: view.otherLoaded })}</span>{/if}
	</span>
	{#if view.state === 'failed' && view.modelId}
		<a class="es-link" href="#/models/{encodeURIComponent(view.modelId)}">{i18n.t('failure.details')}</a>
	{/if}
	{#if view.state === 'draining'}
		<button type="button" class="es-link" onclick={stopNow}>{i18n.t('strip.stopNow')}</button>
	{/if}
	{#if view.state === 'safe'}
		<a class="es-link" href="#/server">{i18n.t('failure.details')}</a>
	{/if}
	{#if view.state === 'stopped' || view.state === 'safe'}
		<button type="button" class="es-link" onclick={startServer} disabled={starting}><Icon name="power" />{i18n.t('strip.start')}</button>
	{/if}
	<span class="slots">
		<span class={['es-item', !tier && 'none']} {...tip(tierTip)} data-strip="tier" aria-hidden={!tier || undefined}>
			{#if through}<span class={['tier', 'mini', !tier && 'ahead']} aria-hidden="true"><span class="ram" style:flex={through.ramBytes}></span><span class="ssd" style:flex={through.driveBytes}></span></span>{/if}
			<span class="fit" data-size={through ? i18n.t('strip.throughDrive') : longest(i18n.t('strip.throughDrive'), i18n.t('strip.inMemory'))}>{tier ? i18n.t(through ? 'strip.throughDrive' : 'strip.inMemory') : NONE}</span>
		</span>
		{@render slot('speed', 'bolt', 'strip.speed', hasModel && view.tokensPerSecond !== undefined && { value: formatNumber(i18n.locale, view.tokensPerSecond) }, { value: formatNumber(i18n.locale, 188.8) })}
		{#if level.atLeast('advanced')}
			{@render slot('drive', 'drive', 'strip.drive', view.driveBytesPerSecond !== undefined && { value: formatRate(i18n.locale, view.driveBytesPerSecond) }, { value: formatRate(i18n.locale, 888 * 2 ** 20) })}
			{@render slot('memory', 'cpu', 'strip.memory', memory && { used: formatGigabytes(i18n.locale, view.memoryUsedBytes ?? 0), total: memory }, { used: formatGigabytes(i18n.locale, 88.8 * 2 ** 30), total: memory || '88GB' })}
		{/if}
	</span>
	{#if version}<a class="version" href="#/settings/about" data-tip={i18n.t('strip.version', { version })} aria-label={i18n.t('strip.version', { version })} data-strip="version"><bdi>{version}</bdi></a>{:else}<span class="version soon" aria-hidden="true"></span>{/if}
</footer>

<style>
	.engine-strip { grid-column: 1 / -1; grid-row: 3; position: relative; display: flex; align-items: center; padding-inline: 10px 8px; font-size: 13px; color: var(--text-2); background: var(--chrome); }
	.es-item { display: flex; align-items: center; gap: 6px; padding-inline: 12px; height: 20px; white-space: nowrap; }
	.es-item + .es-item { border-inline-start: 1px solid var(--border); }
	.es-item :global(svg.i) { width: 14px; height: 14px; }
	.es-item b { color: var(--text); font-weight: 600; }
	.more { color: var(--text-2); }
	.reason { color: var(--text); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.es-link { display: flex; align-items: center; gap: 4px; height: 24px; padding-inline: 8px; border-radius: var(--r-s); color: var(--text-2); font-size: 13px; text-decoration: none; }
	.es-link:hover { background: var(--fill); color: var(--text); }
	.es-link { flex: none; }
	.slots { display: flex; flex: none; }
	.slots .es-item { border-inline-start: 1px solid var(--border); transition: opacity var(--m-snappy) var(--spring-snappy); }
	.none { opacity: .5; }
	.tier.ahead { opacity: .45; }
	.fit { display: inline-grid; font-variant-numeric: tabular-nums; }
	.fit::after { content: attr(data-size); height: 0; overflow: hidden; visibility: hidden; font-weight: 600; }
	/* Its room waits for it, so what is beside it hardly moves when it comes. */
	.soon { box-sizing: content-box; width: 10ch; }
	.version { flex: none; margin-inline-start: auto; padding-inline: 8px 4px; border-radius: var(--r-s); font-size: 12px; color: var(--text-2); text-decoration: none; }
	.version:hover { color: var(--text); }
	.es-link:disabled { opacity: 0.6; cursor: default; }
	.es-link :global(svg.i) { width: 14px; height: 14px; }
	.strip-progress { position: absolute; inset-inline: 0; top: 0; height: 2px; background: var(--fill); overflow: clip; }
	.strip-progress > :global(.fill) { border-radius: 0; background: var(--accent); }
	/* A narrow window (200% zoom): the numbers that the activity screen also shows give way first. */
	.engine-strip { overflow: hidden; }
	[data-strip='state'] { min-width: 0; flex-shrink: 1; }
	[data-strip='state'] :is(b, .text, .text > span) { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.text { grid-template-columns: minmax(0, auto); }
	@media (max-width: 1180px) { [data-strip='drive'] { display: none; } }
	@media (max-width: 999px) { [data-strip='memory'] { display: none; } }
	@media (max-width: 799px) { [data-strip='tier'] { display: none; } }
</style>
