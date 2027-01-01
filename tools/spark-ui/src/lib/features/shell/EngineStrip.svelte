<script lang="ts">
	import { api } from '$lib/api/client';
	import { firstOr } from '$lib/state/first-answers';
	import { describeError, errorText } from '$lib/api/errors';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { formatGigabytes, formatNumber, formatRate } from '$lib/format';
	import { translateParts } from '$lib/i18n';
	import { libraryFit } from '$lib/features/models/fit';
	import { failureMessage } from '$lib/features/models/model-info';
	import { engineView, loadTime } from '$lib/state/engine';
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
	const loads = $derived(view.state === 'loading' || view.state === 'reloading');
	// While a model loads: how much of it, in whole percent (wave UI-8.2), and right after it the time that is left.
	const percent = $derived(`${Math.floor((view.progress ?? 0) * 100)}%`);
	// It comes after a comma, so it does not start with a capital letter.
	const time = $derived((loads ? loadTime(view, i18n.t) : '').replace(/^./, (first) => first.toLowerCase()));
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
				return i18n.t('strip.loading', { percent });
			case 'reloading':
				return i18n.t('strip.reloading', { percent });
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

	// The strip has no empty places: what does not show takes no room. Still nothing in it jumps, because every word and number that
	// changes while the model stays loaded is as wide as its longest form, and the one that changes most stands last.
	const runs = $derived(view.state === 'generating' || view.state === 'loaded');
	// The speed shows as long as a model is loaded. While it rests: the last answer, or the average from before, in a quiet color.
	const speed = $derived(view.tokensPerSecond ?? view.usualTokensPerSecond);
	const speedText = $derived(speed === undefined ? '–' : formatNumber(i18n.locale, speed, speed >= 100 ? 0 : 1, speed >= 100 ? 0 : 1));
	const writes = $derived(view.writing === true && view.tokensPerSecond !== undefined);
	const speedTip = $derived(writes ? undefined : i18n.t(view.tokensPerSecond !== undefined ? 'strip.speedLast' : speed !== undefined ? 'strip.speedUsual' : 'strip.speedNone'));

	// Only a model that reads from the SSD has a division to show. Until the engine tells it, for a moment after the load, it is the one
	// that is expected.
	const tier = $derived(view.tier && view.tier.ramBytes + view.tier.driveBytes > 0 ? view.tier : undefined);
	const waiting = $derived(runs && !tier ? live.library?.models.find((model) => model.id === view.modelId) : undefined);
	const expected = $derived(waiting ? libraryFit(waiting, view.memoryTotalBytes ?? 0) : undefined);
	const through = $derived(!runs ? undefined : tier?.throughDrive ? tier : expected && expected.driveBytes > 0 ? { ramBytes: expected.share * 100, driveBytes: (1 - expected.share) * 100 } : undefined);
	const inMemory = $derived(through ? Math.min(99, Math.max(1, Math.round((through.ramBytes / (through.ramBytes + through.driveBytes)) * 100))) : 100);
	const drive = $derived(level.atLeast('advanced') && view.state === 'generating' && view.driveBytesPerSecond !== undefined ? formatRate(i18n.locale, view.driveBytesPerSecond) : '');
	const memory = $derived(view.memoryTotalBytes ? formatGigabytes(i18n.locale, view.memoryTotalBytes) + 'GB' : '');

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

<footer class="engine-strip" data-state={view.state} aria-label={i18n.t('strip.label')}>
	<span class="es-item" data-strip="state">
		{#if view.state === 'starting'}<span class="gen-dot" aria-hidden="true"></span>{:else}<span class={['live-dot', dot]} aria-hidden="true"></span>{/if}
		{#if hasModel}<b><bdi>{view.modelName}</bdi></b>{/if}
		{#if view.otherLoaded > 0}<span class="more">{i18n.t('strip.more', { count: view.otherLoaded })}</span>{/if}
		<span class="text"
			><span aria-live="polite"
				>{#if loads}{#each translateParts(i18n.locale, view.state === 'reloading' ? 'strip.reloading' : 'strip.loading', { percent }) as part, i (i)}{#if part.param}<span class="fit end" data-size="88%">{part.text}</span>{:else}{part.text}{/if}{/each}{:else if runs}<span class="fit" data-size={i18n.t('strip.loaded')} data-size-too={i18n.t('strip.generating')}>{stateText}</span>{:else}{stateText}{/if}</span
			>{#if time}<span data-strip="time">, {time}</span>{/if}</span
		>
		{#if reason}<span class="reason" data-strip="reason" {...tip(reason)}>{reason}</span>{/if}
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
	{#if runs}
		<span class={['es-item', !writes && 'rests']} data-strip="speed" {...tip(speedTip)}>
			<Icon name="bolt" /><span>{#each translateParts(i18n.locale, 'strip.speed', { value: speedText }) as part, i (i)}{#if part.param}<b class="fit end" data-size="88.8">{part.text}</b>{:else}{part.text}{/if}{/each}</span>
		</span>
		{#if through}
			<span class="es-item" data-strip="tier" {...tip(tier ? i18n.t('mem.divided', { memory: inMemory, drive: 100 - inMemory }) : undefined)}>
				<span class={['tier', 'mini', !tier && 'ahead']} aria-hidden="true"><span class="ram" style:flex={through.ramBytes}></span><span class="ssd" style:flex={through.driveBytes}></span></span>
				<span>{i18n.t('strip.throughDrive')}{#if drive}<span data-strip="drive">, <bdi>{drive}</bdi></span>{/if}</span>
			</span>
		{/if}
	{/if}
	{#if memory}
		<span class="es-item far" data-strip="memory">
			<Icon name="cpu" /><span>{#each translateParts(i18n.locale, 'strip.memory', { used: formatGigabytes(i18n.locale, view.memoryUsedBytes ?? 0), total: memory }) as part, i (i)}{#if part.param === 'used'}<b class="fit end" data-size={(view.memoryTotalBytes ?? 0) >= 10 * 2 ** 30 ? '88.8' : '8.8'}>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
		</span>
	{/if}
	{#if version}<a class="version" href="#/settings/about" data-tip={i18n.t('strip.version', { version })} aria-label={i18n.t('strip.version', { version })} data-strip="version"><bdi>{version}</bdi></a>{:else}<span class="version soon" aria-hidden="true"></span>{/if}
</footer>

<style>
	.engine-strip { grid-column: 1 / -1; grid-row: 3; position: relative; display: flex; align-items: center; padding-inline: 10px 8px; font-size: 13px; color: var(--text-2); background: var(--chrome); }
	.es-item { display: flex; align-items: center; gap: 6px; padding-inline: 12px; height: 20px; white-space: nowrap; }
	.es-item + .es-item:not(.far) { border-inline-start: 1px solid var(--border); }
	.es-item :global(svg.i) { width: 14px; height: 14px; }
	.es-item b { color: var(--text); font-weight: 600; }
	.more { color: var(--text-2); }
	.reason { color: var(--text); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.es-link { display: flex; align-items: center; gap: 4px; height: 24px; padding-inline: 8px; border-radius: var(--r-s); color: var(--text-2); font-size: 13px; text-decoration: none; }
	.es-link:hover { background: var(--fill); color: var(--text); }
	.es-link { flex: none; }
	.es-item { flex: none; font-variant-numeric: tabular-nums; }
	.far { margin-inline-start: auto; }
	.text { white-space: nowrap; }
	/* The speed of an answer that ended is only to know, so it is quiet. */
	[data-strip='speed'] b { transition: color var(--m-fast); }
	.rests b { color: var(--text-2); }
	.tier.ahead { opacity: .45; }
	/* As wide as the longest text that can stand in it, so what stands after it does not move. */
	.fit { display: inline-grid; }
	.end { justify-items: end; }
	.fit::after { content: attr(data-size) '\A' attr(data-size-too); white-space: pre; height: 0; overflow: hidden; visibility: hidden; }
	/* Its room waits for it, so what is beside it hardly moves when it comes. */
	.soon { box-sizing: content-box; width: 10ch; }
	.version { flex: none; padding-inline: 8px 4px; border-radius: var(--r-s); font-size: 12px; color: var(--text-2); text-decoration: none; }
	.version:hover { color: var(--text); }
	.es-link:disabled { opacity: 0.6; cursor: default; }
	.es-link :global(svg.i) { width: 14px; height: 14px; }
	/* A narrow window (200% zoom): the numbers that change give way first, and the memory stays. */
	.engine-strip { overflow: hidden; }
	[data-strip='state'] { min-width: 0; flex-shrink: 1; }
	[data-strip='state'] :is(b, .text, .more) { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	@media (max-width: 999px) { [data-strip='drive'] { display: none; } }
	@media (max-width: 799px) { [data-strip='speed'] { display: none; } }
</style>
