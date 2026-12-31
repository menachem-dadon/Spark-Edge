<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { RouterConfig } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import CodeBlock from '$lib/design-system/components/CodeBlock.svelte';
	import FloatBar from '$lib/design-system/components/FloatBar.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import ScreenTitle from '$lib/design-system/components/ScreenTitle.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { pop } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { forChat, isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { copyText } from '$lib/files';
	import CopyAddress from './CopyAddress.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import NetworkGroup from './NetworkGroup.svelte';
	import { restartServer } from './restart';
	import { addresses, codeSample, engineName, helperModels, serverView, uptime, type Address, type SampleLanguage } from './server';
	import ServerSide from './ServerSide.svelte';

	// The server and its API (10.x): its state, the addresses for other programs, how models load, the network and the keys.
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const toast = useToast();
	const actions = useModelActions();

	let busy = $state(false);
	let restarting = $state(false);
	let language = $state<SampleLanguage>('curl');
	// A setting that was refused goes back to the saved value.
	let settingKey = $state(0);
	let now = $state(Date.now());

	const status = $derived(live.status);
	const config = $derived(status?.config);
	const view = $derived(serverView(live.connection === 'open', status, restarting));
	const running = $derived(['ready', 'starting', 'restarting', 'recovering', 'draining'].includes(view));
	const port = $derived(status?.manager_port ?? (Number(location.port) || 7272));
	const newPort = $derived(config && status && config.manager_port !== status.manager_port ? config.manager_port : 0);
	const list = $derived(addresses(port));
	const loadedIds = $derived(live.models.filter((model) => isLoaded(runtimeStatus(live.models, model.id))).map((model) => model.id));
	const helpers = $derived(helperModels(live.library?.models ?? []));
	const helperOptions = $derived([{ value: '', label: i18n.t('server.helperOff') }, ...helpers.map((model) => ({ value: model.id, label: model.display_name }))]);

	const title: Record<typeof view, MessageKey> = {
		ready: 'server.ready',
		starting: 'server.starting',
		restarting: 'server.restarting',
		recovering: 'server.recovering',
		draining: 'server.draining',
		safe: 'server.safe',
		stopped: 'server.stopped',
		exited: 'server.exited',
		offline: 'server.offline'
	};
	const sub = $derived.by(() => {
		if (view === 'restarting' || view === 'starting') return i18n.t('server.restartingSub');
		if (view === 'recovering') return i18n.t('server.recoveringSub');
		if (view === 'draining') {
			const seconds = Math.max(0, Math.ceil(((status?.draining?.deadline_ms ?? now) - now) / 1000));
			return i18n.t('server.drainingSub', { requests: i18n.t('server.requests', { count: status?.active_requests ?? 0 }), seconds });
		}
		if (view === 'safe') return i18n.t('server.safeSub');
		if (view === 'stopped') return i18n.t('server.stoppedSub');
		if (view === 'exited') return i18n.t('server.exitedSub');
		if (view === 'offline') return i18n.t('server.offlineSub');
		const time = status?.started_at_ms ? uptime(now - status.started_at_ms, i18n.t) : '';
		const engine = i18n.t('server.engine', { name: engineName(status?.engine ?? '') });
		return `${time ? i18n.t('server.up', { time }) : i18n.t('server.upNow')} · ${engine}`;
	});

	$effect(() => {
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), view === 'draining' ? 500 : 15_000);
		return () => clearInterval(timer);
	});

	// "Restarting" stays until the server answers again, or for a while when it does not.
	$effect(() => {
		if (!restarting) return;
		const timer = setTimeout(() => (restarting = false), 60_000);
		return () => clearTimeout(timer);
	});
	let before = 0;
	$effect(() => {
		if (restarting && status?.phase === 'ready' && (status.started_at_ms ?? 0) !== before) restarting = false;
	});

	// The names and the descriptions of the addresses. "OpenAI" and the others are product names, the same in every language.
	const names: Record<Address['id'], string> = $derived({ openai: 'OpenAI', anthropic: 'Anthropic', responses: 'OpenAI Responses', models: i18n.t('server.modelsName') });
	const about: Record<Address['id'], 'server.openaiDesc' | 'server.anthropicDesc' | 'server.responsesDesc' | 'server.modelsDesc'> = {
		openai: 'server.openaiDesc',
		anthropic: 'server.anthropicDesc',
		responses: 'server.responsesDesc',
		models: 'server.modelsDesc'
	};

	const languages = [
		{ value: 'curl' as const, label: 'curl' },
		{ value: 'python' as const, label: 'Python' },
		{ value: 'javascript' as const, label: 'JavaScript' }
	];
	// The sample has the model that is loaded now, as that one answers at once. It is a chat request, so it needs a chat model.
	const chatModels = $derived((live.library?.models ?? []).filter((model) => model.available && forChat(model)).map((model) => model.id));
	const chatLoaded = $derived(loadedIds.filter((id) => chatModels.includes(id)));
	const sampleModel = $derived(chatLoaded.find((id) => id !== config?.background_model) ?? chatLoaded[0] ?? chatModels[0] ?? 'model');
	const needsKey = $derived((live.access?.keys.length ?? 0) > 0);
	const sampleKey = $derived(needsKey ? i18n.t('server.sampleKey') : '');
	const sample = $derived(codeSample(language, `http://127.0.0.1:${port}/v1`, sampleModel, i18n.t('server.sampleHello'), sampleKey));

	async function copySample(text: string) {
		const done = await copyText(text);
		if (done) toast.say(i18n.t('server.sampleCopied'));
		else toast.show(i18n.t('server.copyFailed'), { tone: 'error' });
		return done;
	}

	const crashes = $derived(status?.crash_count ?? 0);

	// Outside of run, as the stop that waits holds it.
	async function endWait(end: 'now' | 'cancel') {
		try {
			await api.drain(end);
		} catch (reason) {
			actions.error(reason);
		}
	}

	// With values: the task saves them, so an error shows in their row.
	async function run(task: () => Promise<void>, values: Partial<RouterConfig> | null = null) {
		if (busy) return;
		busy = true;
		try {
			await task();
		} catch (reason) {
			if (values) marks.failed(values, errorText(describeError(reason, i18n.locale)));
			else actions.error(reason);
		} finally {
			busy = false;
			settingKey++;
		}
	}

	const restart = () =>
		run(async () => {
			before = status?.started_at_ms ?? 0;
			restarting = true;
			const result = await restartServer(i18n.t, i18n.locale, config?.manager_port ?? port);
			// "restarted" is false when the user canceled, and also when the window moves to a new port and closes this page
			if (result.failed || !result.restarted) restarting = false;
			toast.show(result.text, result.failed ? { tone: 'error' } : {});
		});

	const toggle = () =>
		run(async () => {
			if (!running) {
				await api.startServer();
				toast.say(i18n.t('strip.starting.toast'));
				return;
			}
			try {
				await api.stopServer();
				restarting = false;
				toast.say(i18n.t('server.stoppedToast'));
			} catch (reason) {
				// 409: the user canceled the wait for the running requests, or another stop waits already.
				if (!(reason instanceof ApiError && reason.status === 409)) throw reason;
				toast.show(i18n.t(reason.code === 'cancelled' ? 'server.cancelled' : 'server.alreadyStopping'));
			}
		});

	// The same values as a new installation (router_config in tools/sparkmoe/sparkmoe.cpp).
	const usual: Partial<RouterConfig> = { models_autoload: true, models_max: 1, background_model: '', manager_port: 7272, port: 0 };
	const marks = useRowMarks<RouterConfig>(() => config, () => usual, (patch) => save(patch));

	const save = (patch: Partial<RouterConfig>) =>
		run(async () => {
			if (!status) return;
			try {
				const result = await api.setConfig(patch, status.revision);
				live.apply('status', result.status);
				marks.saved(patch);
			} catch (reason) {
				// Another window saved first: show its values.
				if (reason instanceof ApiError && reason.status === 409) live.apply('status', await api.getStatus());
				throw reason;
			}
		}, patch);
</script>

<Page>
	{#snippet head()}
		<div class="page-head">
			<div>
				<ScreenTitle title={i18n.t('screen.server')} {...explain('screen.serverSub')} />
			</div>
			<div class="head-actions">
				<Button icon="refresh" disabled={busy || view === 'offline' || view === 'draining'} onclick={() => void restart()}>{i18n.t('server.restart')}</Button>
				<Button icon={running ? 'stop' : 'play'} disabled={busy || view === 'offline' || view === 'draining'} onclick={() => void toggle()}>{i18n.t(running ? 'server.stop' : 'server.start')}</Button>
			</div>
		</div>
	{/snippet}

	{#snippet side()}<ServerSide />{/snippet}

	<div class="card" data-state={view}>
		<div class="hero-status">
			<span class={['big-icon', view !== 'ready' && 'stopped']} aria-hidden="true"><Icon name="server" /></span>
			<div role="status"><h2>{i18n.t(title[view])}</h2><div class="muted">{sub}</div></div>
		</div>
		{#if view === 'draining'}
			<div class="hero-actions">
				<Button size="sm" icon="stop" onclick={() => void endWait('now')}>{i18n.t(status?.draining?.action === 'restart' ? 'server.restartNow' : 'server.stopNow')}</Button>
				<Button size="sm" onclick={() => void endWait('cancel')}>{i18n.t('common.cancel')}</Button>
			</div>
		{:else if view === 'safe'}
			<div class="hero-actions">
				<Button size="sm" variant="primary" icon="play" disabled={busy} onclick={() => void toggle()}>{i18n.t('server.start')}</Button>
				<a class="log-link" href="#/activity/logs">{i18n.t('server.openLog')}</a>
			</div>
		{:else if crashes > 0}
			<p class="muted crash-note">{i18n.t('server.crashNote', { count: crashes })} <a class="log-link" href="#/activity/logs">{i18n.t('server.openLog')}</a></p>
		{/if}
		{#if (view === 'exited' || view === 'safe') && status?.last_error}<p class="last-error mono-in">{status.last_error}</p>{/if}
		<div class="stat-row">
			<div class="stat"><div class="k">{i18n.t('server.active')}</div><div class="v" data-stat="active">{live.requests?.active.length ?? status?.active_requests ?? 0}</div></div>
			<div class="stat">
				<div class="k">{i18n.t('server.loaded')}</div>
				<div class="v" data-stat="loaded">{loadedIds.length}{#if config?.models_max}{' '}<small>{i18n.t('server.loadedOf', { max: config.models_max })}</small>{/if}</div>
			</div>
			<div class="stat"><div class="k">{i18n.t('server.today')}</div><div class="v" data-stat="today">{new Intl.NumberFormat(i18n.locale).format(live.requests?.today ?? 0)}</div></div>
			<div class="stat"><div class="k">{i18n.t('server.port')}</div><div class="v" data-stat="port"><bdi>{port}</bdi></div></div>
		</div>
	</div>

	<SettingGroup title={i18n.t('server.addresses')}>
		{#each list as address (address.id)}
			<div class="ep">
				<div><div class="epn">{names[address.id]}</div><div class="epd">{i18n.t(about[address.id])}</div></div>
				<div class="url">{address.url}</div>
				<CopyAddress url={address.url} name={names[address.id]} />
			</div>
		{/each}
	</SettingGroup>

	<h3 class="sgroup-title">{i18n.t('server.samples')}</h3>
	<div class="card samples">
		<Segmented options={languages} bind:value={language} label={i18n.t('server.sampleLanguage')} />
		<CodeBlock title={language} text={sample.map(([, text]) => text).join('')} copyLabel={i18n.t('server.copy')} onCopy={copySample}>
			{#each sample as [kind, text], index (index)}{#if kind}<span class="tok-{kind}">{text}</span>{:else}{text}{/if}{/each}
		</CodeBlock>
		{#if needsKey}<p class="muted key-hint">{i18n.t('server.sampleKeyHint', { key: sampleKey })}</p>{/if}
	</div>

	<SettingGroup title={i18n.t('server.loading')}>
		{#key settingKey}
			<SettingRow icon="power" title={i18n.t('server.autoload')} {...explain('server.autoloadDesc')} {...marks.row('models_autoload')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={config?.models_autoload ?? true} disabled={!config || busy} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ models_autoload: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="layers" title={i18n.t('server.max')} {...explain('server.maxDesc')} {...marks.row('models_max')}>
				{#snippet control({ titleId, descId })}
					<NumberInput value={config?.models_max ?? 0} min={0} max={64} says={{ 0: i18n.t('field.noLimit') }} labelledby={titleId} describedby={descId} disabled={!config || busy} onCommit={(value) => void save({ models_max: value })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="models" title={i18n.t('server.helper')} {...explain('server.helperDesc')} {...marks.row('background_model')}>
				{#snippet control({ titleId, descId })}
					<Select options={helperOptions} value={config?.background_model ?? ''} disabled={!config || busy} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void save({ background_model: value })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	{#key settingKey}<NetworkGroup {config} disabled={busy} {marks} onConfig={(patch) => void save(patch)} />{/key}
	<FloatBar>
		{#if status?.pending}
			<div class="banner pending" role="status" in:pop out:pop>
				<Icon name="info" />
				<span class="grow">{i18n.t('server.pending')}{#if newPort}{' '}{i18n.t('server.pendingPort', { url: `http://127.0.0.1:${newPort}` })}{#if !live.ui?.values.chatImport}{' '}{i18n.t('server.pendingPortOld')}{/if}{/if}</span>
				<Button size="sm" variant="primary" disabled={busy} onclick={() => void restart()}>{i18n.t('server.apply')}</Button>
			</div>
		{/if}
	</FloatBar>
</Page>

<style>
	.hero-status { display: flex; align-items: center; gap: 16px; }
	.big-icon { width: 46px; height: 46px; border-radius: var(--r-m); display: grid; place-items: center; background: var(--success-soft); color: var(--success); flex: none; }
	.big-icon :global(svg.i) { width: 24px; height: 24px; }
	.big-icon.stopped { background: var(--surface-2); color: var(--text-2); }
	.hero-status h2 { font: 600 20px/1.3 var(--font-display); margin: 0; }
	.hero-actions { display: flex; align-items: center; gap: 10px; margin-top: 14px; }
	.crash-note { margin: 12px 0 0; font-size: 13px; }
	.log-link { font-size: 13px; }
	.last-error { margin: 12px 0 0; color: var(--danger); white-space: pre-wrap; overflow-wrap: anywhere; }
	.stat-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; margin-top: 16px; }
	.stat-row > .stat { background: none; border: 0; border-inline-start: 1px solid var(--line-soft); border-radius: 0; padding: 2px 16px; }
	.stat-row > .stat:first-child { border-inline-start: 0; padding-inline-start: 0; }
	.ep { display: grid; grid-template-columns: 170px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding-block: 12px; padding-inline: 14px 18px; }
	.ep + .ep { border-top: 1px solid var(--line-soft); }
	.epn { font-weight: 600; font-size: 14px; }
	.epd { font-size: 12px; color: var(--text-2); }
	.sgroup-title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; margin: 24px 2px 10px; }
	.samples { padding: 14px; }
	.samples :global(.codeblock) { margin: 12px 0 0; }
	.key-hint { margin: 10px 2px 0; font-size: 13px; }
	@media (max-width: 1180px) {
		.stat-row { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 14px; }
		.stat-row > .stat:nth-child(odd) { border-inline-start: 0; padding-inline-start: 0; }
	}
</style>
