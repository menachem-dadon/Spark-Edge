<script lang="ts">
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { AccessKey, RouterConfig } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import CopyAddress from './CopyAddress.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { tip } from '$lib/design-system/tip';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks, type RowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { ago, day } from '$lib/time';
	import AccessKeyDialog from './AccessKeyDialog.svelte';

	// The ports, the access of other computers and the access keys (S-02, S-03).
	interface Props {
		config: RouterConfig | undefined;
		disabled: boolean;
		marks: RowMarks<RouterConfig>;
		onConfig: (patch: Partial<RouterConfig>) => void;
	}

	let { config, disabled, marks, onConfig }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const toast = useToast();
	const actions = useModelActions();

	let creating = $state(false);
	let forNetwork = $state(false);
	let revoked = $state<AccessKey | null>(null);
	let confirming = $state(false);
	let busy = $state(false);
	// A switch that was refused goes back to the saved value.
	let switchKey = $state(0);
	let now = $state(Date.now());

	const access = $derived(live.access);
	const network = $derived(access?.network);
	const keys = $derived(access?.keys ?? []);

	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		if (!live.access) api.getAccess().then((value) => live.apply('access', value), () => undefined);
	});

	// With values: the task saves them, so an error shows in their row.
	async function run(task: () => Promise<void>, values: { enabled: boolean } | null = null) {
		if (busy) return;
		busy = true;
		try {
			await task();
		} catch (reason) {
			if (values) lan.failed(values, errorText(describeError(reason, i18n.locale)));
			else actions.error(reason);
		} finally {
			busy = false;
			switchKey++;
		}
	}

	const lan = useRowMarks<{ enabled: boolean }>(() => network, () => ({ enabled: false }), () => setNetwork(false));

	const setNetwork = (enabled: boolean) =>
		run(async () => {
			const result = await api.setNetworkAccess(enabled);
			live.apply('access', result.access);
			lan.saved({ enabled });
			const open = result.access.network.enabled;
			if (open && !result.access.network.listening) toast.show(i18n.t('server.lanBlocked'), { tone: 'error' });
			else toast.say(i18n.t(open ? 'server.lanOn' : 'server.lanOff'));
		}, { enabled });

	// Access from the network needs a key, so the first time asks for one.
	function toggle(enabled: boolean) {
		if (enabled && keys.length === 0) {
			switchKey++;
			create(true);
		} else void setNetwork(enabled);
	}

	function create(network: boolean) {
		forNetwork = network;
		creating = true;
	}

	function created() {
		if (forNetwork) void setNetwork(true);
	}

	const revoke = (key: AccessKey) =>
		run(async () => {
			const result = await api.removeAccessKey(key.id);
			live.apply('access', result.access);
			toast.say(i18n.t('server.keyRevoked', { name: key.name }));
		});

	const usedText = (key: AccessKey) => (key.last_used_ms ? i18n.t('server.keyUsed', { when: ago(i18n.locale, i18n.t, key.last_used_ms, now) }) : i18n.t('server.keyUnused'));
</script>

<SettingGroup title={i18n.t('server.network')}>
	<SettingRow icon="plug" title={i18n.t('server.port')} {...explain('server.portDesc')} {...marks.row('manager_port')}>
		{#snippet control({ titleId, descId })}
			<NumberInput value={config?.manager_port ?? 7272} min={1024} max={65535} labelledby={titleId} describedby={descId} disabled={disabled || !config} onCommit={(value) => onConfig({ manager_port: value })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="cpu" min="developer" title={i18n.t('server.internalPort')} {...explain('server.internalPortDesc')} {...marks.row('port')}>
		{#snippet control({ titleId, descId })}
			<NumberInput value={config?.port ?? 0} auto={0} min={1024} max={65535} labelledby={titleId} describedby={descId} disabled={disabled || !config} onCommit={(value) => onConfig({ port: value })} />
		{/snippet}
	</SettingRow>
	{#key switchKey}
		<SettingRow icon="wifi" title={i18n.t('server.lan')} {...explain('server.lanDesc')} {...lan.row('enabled')}>
			{#snippet control({ titleId, descId })}
				<Switch checked={network?.enabled ?? false} disabled={!network || busy} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => toggle(event.currentTarget.checked)} />
			{/snippet}
		</SettingRow>
	{/key}
	{#if network?.enabled}
		<div class="lan" role="status">
			{#if !network.listening}<span class="bad">{i18n.t('server.lanBlocked')}</span>
			{:else if network.urls.length === 0}<span class="muted">{i18n.t('server.lanNoAddress')}</span>
			{:else}
				<span class="muted">{i18n.t('server.lanAddress')}</span>
				{#each network.urls as url (url)}
					<span class="lan-url"><code class="url">{url}</code><CopyAddress {url} name={url} /></span>
				{/each}
			{/if}
		</div>
	{/if}
	<!-- Away from home: a private network between the devices, and no port open to the internet (wave UI-8.1). -->
	<p class="away" data-tailscale><a href="https://tailscale.com/download" target="_blank" rel="noreferrer" {...tip(i18n.t('server.awayText'))} data-tip-kind="help">{i18n.t('server.awayLink')}</a></p>
	<SettingRow icon="key" layout="stack" title={i18n.t('server.keys')} {...explain('server.keysDesc')}>
		{#snippet control()}
			<div class="keys">
				{#each keys as key (key.id)}
					<div class="key">
						<div class="who"><b>{key.name}</b> <span class="muted">· {i18n.t('server.keyCreated', { when: day(i18n.locale, i18n.t, key.created_ms, now) })} · {usedText(key)}</span></div>
						<code class="mono-in">{key.hint}</code>
						<Button size="sm" variant="danger" disabled={busy} aria-label={i18n.t('server.keyRevokeFor', { name: key.name })} onclick={() => ((revoked = key), (confirming = true))}>{i18n.t('server.keyRevoke')}</Button>
					</div>
				{/each}
				<div><Button size="sm" icon="plus" disabled={!access} onclick={() => create(false)}>{i18n.t('server.keyCreate')}</Button></div>
			</div>
		{/snippet}
	</SettingRow>
</SettingGroup>

<AccessKeyDialog bind:open={creating} {forNetwork} onCreated={created} />
<ConfirmDialog bind:open={confirming} title={i18n.t('server.keyRevokeTitle', { name: revoked?.name ?? '' })} confirm={i18n.t('server.keyRevokeOk')} cancel={i18n.t('server.keyKeep')} onConfirm={() => revoked && void revoke(revoked)}>
	<p>{i18n.t('server.keyRevokeText')}</p>
	{#if keys.length === 1}<p>{i18n.t('server.keyRevokeLast')}</p>{/if}
</ConfirmDialog>

<style>
	.keys { display: grid; gap: 8px; min-width: 0; }
	.key { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 10px; align-items: center; border: 1px solid transparent; border-radius: var(--r-s); padding: 8px 10px; font-size: 14px; background: var(--inner); }
	.who { overflow-wrap: anywhere; }
	.lan { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-block: 0 14px; padding-inline: 68px 18px; font-size: 13px; }
	.lan-url { display: inline-flex; align-items: center; gap: 4px; }
	.away { margin: 0; padding-block: 0 14px; padding-inline: 68px 18px; font-size: 13px; color: var(--text-2); }
	.away a { color: var(--accent); font-weight: 600; text-decoration: none; }
	.away a:hover { text-decoration: underline; }
	.bad { color: var(--danger); }
</style>
