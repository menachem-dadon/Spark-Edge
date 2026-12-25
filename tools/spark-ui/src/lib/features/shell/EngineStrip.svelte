<script lang="ts">
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatGigabytes, formatNumber, formatRate } from '$lib/format';
	import { translateParts, type MessageKey, type Params } from '$lib/i18n';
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

	function parts(key: MessageKey, params: Params) {
		return translateParts(i18n.locale, key, params);
	}

	// The version of the program, at the end of the strip.
	let version = $state('');
	$effect(() => {
		if (version || live.connection !== 'open') return;
		api.getAbout().then(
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
	{#if percent !== undefined}
		<!-- A thin bar of one color along the top of the strip. The text next to the model says the same percent. -->
		<span class="strip-progress" role="progressbar" aria-label={stateText} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style:width="{percent}%"></i></span>
	{/if}
	<span class="es-item" data-strip="state">
		{#if view.state === 'starting'}<span class="gen-dot" aria-hidden="true"></span>{:else}<span class={['live-dot', dot]} aria-hidden="true"></span>{/if}
		{#if hasModel}<b><bdi>{view.modelName}</bdi></b>{/if}
		<span aria-live="polite">{stateText}</span>
		{#if reason}<span class="reason" data-strip="reason" title={reason}>{reason}</span>{/if}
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
	{#if view.tier && view.tier.ramBytes + view.tier.driveBytes > 0}
		<span class="es-item" title={i18n.t('strip.tierTitle')} data-strip="tier">
			<span class="tier mini" aria-hidden="true"><span class="ram" style:flex={view.tier.ramBytes}></span>{#if view.tier.driveBytes > 0}<span class="ssd" style:flex={view.tier.driveBytes}></span>{/if}</span>
			{i18n.t(view.tier.throughDrive ? 'strip.throughDrive' : 'strip.inMemory')}
		</span>
	{/if}
	{#if hasModel && view.tokensPerSecond !== undefined}
		<span class="es-item" data-strip="speed">
			<Icon name="bolt" />
			<span>{#each parts('strip.speed', { value: formatNumber(i18n.locale, view.tokensPerSecond) }) as part, i (i)}{#if part.param}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
		</span>
	{/if}
	{#if level.atLeast('advanced') && view.driveBytesPerSecond !== undefined}
		<span class="es-item" data-strip="drive">
			<Icon name="drive" />
			<span>{#each parts('strip.drive', { value: formatRate(i18n.locale, view.driveBytesPerSecond) }) as part, i (i)}{#if part.param}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
		</span>
	{/if}
	{#if level.atLeast('advanced') && view.memoryTotalBytes}
		<span class="es-item" data-strip="memory">
			<Icon name="cpu" />
			<span>{#each parts('strip.memory', { used: formatGigabytes(i18n.locale, view.memoryUsedBytes ?? 0), total: formatGigabytes(i18n.locale, view.memoryTotalBytes) + 'GB' }) as part, i (i)}{#if part.param === 'used'}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</span>
		</span>
	{/if}
	{#if version}<a class="version" href="#/settings/about" title={i18n.t('strip.version', { version })} aria-label={i18n.t('strip.version', { version })} data-strip="version"><bdi>{version}</bdi></a>{/if}
</footer>

<style>
	.engine-strip { grid-column: 1 / -1; grid-row: 3; position: relative; display: flex; align-items: center; padding-inline: 10px 8px; font-size: 12.5px; color: var(--text-2); background: var(--chrome); }
	.es-item { display: flex; align-items: center; gap: 6px; padding-inline: 12px; height: 20px; white-space: nowrap; }
	.es-item + .es-item { border-inline-start: 1px solid var(--border); }
	.es-item :global(svg.i) { width: 14px; height: 14px; }
	.es-item b { color: var(--text); font-weight: 600; }
	.more { color: var(--text-2); }
	.reason { color: var(--text); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.es-link { display: flex; align-items: center; gap: 4px; height: 24px; padding-inline: 8px; border-radius: 6px; color: var(--text-2); font-size: 12.5px; text-decoration: none; }
	.es-link:hover { background: var(--fill); color: var(--text); }
	.version { margin-inline-start: auto; flex: none; padding-inline: 8px 4px; border-radius: 6px; font-size: 11.5px; color: var(--text-2); text-decoration: none; }
	.version:hover { color: var(--text); }
	.es-link:disabled { opacity: 0.6; cursor: default; }
	.es-link :global(svg.i) { width: 14px; height: 14px; }
	.strip-progress { position: absolute; inset-inline: 0; top: 0; height: 2px; background: var(--fill); }
	.strip-progress > i { display: block; height: 100%; background: var(--accent); transition: width .25s linear; }
	/* A narrow window (200% zoom): the numbers that the activity screen also shows give way first. */
	.engine-strip { overflow: hidden; }
	[data-strip='state'] { min-width: 0; flex-shrink: 1; }
	[data-strip='state'] b { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	@media (max-width: 999px) { [data-strip='drive'], [data-strip='memory'] { display: none; } }
	@media (max-width: 799px) { [data-strip='tier'] { display: none; } }
</style>
