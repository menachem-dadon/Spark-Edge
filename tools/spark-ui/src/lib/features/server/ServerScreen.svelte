<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import type { RouterConfig } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import CodeBlock from '$lib/design-system/components/CodeBlock.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { copyText } from '$lib/files';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import NetworkGroup from './NetworkGroup.svelte';
	import { restartServer } from './restart';
	import { addresses, codeSample, engineName, helperModels, serverView, uptime, type Address, type SampleLanguage } from './server';
	import ServerSide from './ServerSide.svelte';

	// The server and its API (10.x): its state, the addresses for other programs, how models load, the network and the keys.
	const i18n = useI18n();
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
	const running = $derived(view === 'ready' || view === 'starting' || view === 'restarting');
	const port = $derived(status?.manager_port ?? (Number(location.port) || 18080));
	const newPort = $derived(config && status && config.manager_port !== status.manager_port ? config.manager_port : 0);
	const list = $derived(addresses(port));
	const loadedIds = $derived(live.models.filter((model) => isLoaded(runtimeStatus(live.models, model.id))).map((model) => model.id));
	const helpers = $derived(helperModels(live.library?.models ?? []));
	const helperOptions = $derived([{ value: '', label: i18n.t('server.helperOff') }, ...helpers.map((model) => ({ value: model.id, label: model.display_name }))]);

	const title: Record<typeof view, 'server.ready' | 'server.starting' | 'server.restarting' | 'server.stopped' | 'server.exited' | 'server.offline'> = {
		ready: 'server.ready',
		starting: 'server.starting',
		restarting: 'server.restarting',
		stopped: 'server.stopped',
		exited: 'server.exited',
		offline: 'server.offline'
	};
	const sub = $derived.by(() => {
		if (view === 'restarting' || view === 'starting') return i18n.t('server.restartingSub');
		if (view === 'stopped') return i18n.t('server.stoppedSub');
		if (view === 'exited') return i18n.t('server.exitedSub');
		if (view === 'offline') return i18n.t('server.offlineSub');
		const time = status?.started_at_ms ? uptime(now - status.started_at_ms, i18n.t) : '';
		const engine = i18n.t('server.engine', { name: engineName(status?.engine ?? '') });
		return `${time ? i18n.t('server.up', { time }) : i18n.t('server.upNow')} · ${engine}`;
	});

	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 15_000);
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
	// The sample has the model that is loaded now, as that one answers at once.
	const sampleModel = $derived(loadedIds.find((id) => id !== config?.background_model) ?? loadedIds[0] ?? live.library?.models.find((model) => model.available && !model.draft_only)?.id ?? 'model');
	const needsKey = $derived((live.access?.keys.length ?? 0) > 0);
	const sampleKey = $derived(needsKey ? i18n.t('server.sampleKey') : '');
	const sample = $derived(codeSample(language, `http://127.0.0.1:${port}/v1`, sampleModel, i18n.t('server.sampleHello'), sampleKey));

	async function copy(text: string, done: string) {
		const ok = await copyText(text);
		toast.show(ok ? done : i18n.t('server.copyFailed'), ok ? {} : { tone: 'error' });
	}

	async function run(task: () => Promise<void>) {
		if (busy) return;
		busy = true;
		try {
			await task();
		} catch (reason) {
			actions.error(reason);
		} finally {
			busy = false;
			settingKey++;
		}
	}

	const restart = () =>
		run(async () => {
			before = status?.started_at_ms ?? 0;
			const result = await restartServer(i18n.t, i18n.locale, config?.manager_port ?? port);
			restarting = !result.failed;
			toast.show(result.text, result.failed ? { tone: 'error' } : {});
		});

	const toggle = () =>
		run(async () => {
			if (!running) {
				await api.startServer();
				toast.show(i18n.t('strip.starting.toast'));
				return;
			}
			try {
				await api.stopServer();
				restarting = false;
				toast.show(i18n.t('server.stoppedToast'));
			} catch (reason) {
				// 409: the manager waits for running requests before it stops.
				if (!(reason instanceof ApiError && reason.status === 409)) throw reason;
				toast.show(i18n.t('server.stopBusy'), { tone: 'error' });
			}
		});

	const save = (patch: Partial<RouterConfig>) =>
		run(async () => {
			if (!status) return;
			try {
				const result = await api.setConfig(patch, status.revision);
				live.apply('status', result.status);
			} catch (reason) {
				// Another window saved first: show its values.
				if (reason instanceof ApiError && reason.status === 409) live.apply('status', await api.getStatus());
				throw reason;
			}
		});
</script>

<div class="page">
	<div class="page-inner">
		<div class="page-head">
			<div>
				<h1 class="page-title">{i18n.t('screen.server')}</h1>
				<div class="page-sub">{i18n.t('screen.serverSub')}</div>
			</div>
			<div class="head-actions">
				<Button icon="refresh" disabled={busy || view === 'offline'} onclick={() => void restart()}>{i18n.t('server.restart')}</Button>
				<Button icon={running ? 'stop' : 'play'} disabled={busy || view === 'offline'} onclick={() => void toggle()}>{i18n.t(running ? 'server.stop' : 'server.start')}</Button>
			</div>
		</div>

		<div class="mgrid">
			<div>
				{#if status?.pending}
					<div class="banner pending" role="status">
						<Icon name="info" />
						<span class="grow">{i18n.t('server.pending')}{#if newPort}{' '}{i18n.t('server.pendingPort', { url: `http://127.0.0.1:${newPort}` })}{/if}</span>
						<Button size="sm" variant="primary" disabled={busy} onclick={() => void restart()}>{i18n.t('server.apply')}</Button>
					</div>
				{/if}

				<div class="card" data-state={view}>
					<div class="hero-status">
						<span class={['big-icon', view !== 'ready' && 'stopped']} aria-hidden="true"><Icon name="server" /></span>
						<div role="status"><h2>{i18n.t(title[view])}</h2><div class="muted">{sub}</div></div>
					</div>
					{#if view === 'exited' && status?.last_error}<p class="last-error mono-in">{status.last_error}</p>{/if}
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
							<Button size="sm" icon="copy" aria-label={i18n.t('server.copyFor', { name: names[address.id] })} onclick={() => void copy(address.url, i18n.t('server.copied', { name: names[address.id] }))}>{i18n.t('server.copy')}</Button>
						</div>
					{/each}
				</SettingGroup>

				<h3 class="sgroup-title">{i18n.t('server.samples')}</h3>
				<div class="card samples">
					<Segmented options={languages} bind:value={language} label={i18n.t('server.sampleLanguage')} />
					<CodeBlock title={language} text={sample.map(([, text]) => text).join('')} copyLabel={i18n.t('server.copy')} onCopy={(text) => void copy(text, i18n.t('server.sampleCopied'))}>
						{#each sample as [kind, text], index (index)}{#if kind}<span class="tok-{kind}">{text}</span>{:else}{text}{/if}{/each}
					</CodeBlock>
					{#if needsKey}<p class="muted key-hint">{i18n.t('server.sampleKeyHint', { key: sampleKey })}</p>{/if}
				</div>

				<SettingGroup title={i18n.t('server.loading')}>
					{#key settingKey}
						<SettingRow icon="power" title={i18n.t('server.autoload')} description={i18n.t('server.autoloadDesc')}>
							{#snippet control({ titleId, descId })}
								<Switch checked={config?.models_autoload ?? true} disabled={!config || busy} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ models_autoload: event.currentTarget.checked })} />
							{/snippet}
						</SettingRow>
						<SettingRow icon="layers" title={i18n.t('server.max')} description={i18n.t('server.maxDesc')}>
							{#snippet control({ titleId, descId })}
								<NumberInput value={config?.models_max ?? 0} min={0} max={64} labelledby={titleId} describedby={descId} disabled={!config || busy} onCommit={(value) => void save({ models_max: value })} />
							{/snippet}
						</SettingRow>
						<SettingRow icon="models" title={i18n.t('server.helper')} description={i18n.t('server.helperDesc')}>
							{#snippet control({ titleId, descId })}
								<Select options={helperOptions} value={config?.background_model ?? ''} disabled={!config || busy} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void save({ background_model: value })} />
							{/snippet}
						</SettingRow>
					{/key}
				</SettingGroup>

				{#key settingKey}<NetworkGroup {config} disabled={busy} onConfig={(patch) => void save(patch)} onCopy={(url, name) => void copy(url, i18n.t('server.copied', { name }))} />{/key}
			</div>
			<ServerSide />
		</div>
	</div>
</div>

<style>
	.mgrid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 24px; align-items: start; margin-top: 20px; }
	.pending { margin-bottom: 12px; }
	.hero-status { display: flex; align-items: center; gap: 16px; }
	.big-icon { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; background: var(--success-soft); color: var(--success); flex: none; }
	.big-icon :global(svg.i) { width: 24px; height: 24px; }
	.big-icon.stopped { background: var(--surface-2); color: var(--text-2); }
	.hero-status h2 { font: 600 18px/1.3 var(--font-display); margin: 0; }
	.last-error { margin: 12px 0 0; color: var(--danger); white-space: pre-wrap; overflow-wrap: anywhere; }
	.stat-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
	.ep { display: grid; grid-template-columns: 170px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding-block: 12px; padding-inline: 14px 18px; }
	.ep + .ep { border-top: 1px solid var(--border); }
	.epn { font-weight: 600; font-size: 13.5px; }
	.epd { font-size: 12px; color: var(--text-2); }
	.sgroup-title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; margin: 24px 2px 10px; }
	.samples { padding: 14px; }
	.samples :global(.codeblock) { margin: 12px 0 0; }
	.key-hint { margin: 10px 2px 0; font-size: 12.5px; }
	@media (max-width: 1180px) {
		.mgrid { grid-template-columns: minmax(0, 1fr); }
		.stat-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
</style>
