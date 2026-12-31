<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { DownloadSettings, ModelFolder, RouterConfig, StorageUsage } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import FloatBar from '$lib/design-system/components/FloatBar.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { pop } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { restartServer } from '$lib/features/server/restart';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const toast = useToast();
	const actions = useModelActions();
	const GB = 1024 ** 3;

	let storage = $state<StorageUsage | null>(null);
	let folders = $state<ModelFolder[]>([]);
	let downloads = $state<DownloadSettings | null>(null);
	let token = $state('');
	let busy = $state(false);
	let switchKey = $state(0);

	const config = $derived(live.status?.config);
	const capacity = $derived(storage?.drive?.capacity_bytes ?? 0);
	const drive = $derived(/^[A-Za-z]:/.exec(storage?.drive?.path ?? '')?.[0]?.toUpperCase() ?? '');
	const cacheMax = $derived((config?.prompt_disk_cache_gib ?? 16) * GB);

	async function refresh() {
		const [usage, list, settings] = await Promise.allSettled([api.getStorage(), api.getModelFolders(), api.getDownloadSettings()]);
		if (usage.status === 'fulfilled') storage = usage.value;
		if (list.status === 'fulfilled') folders = list.value.folders;
		if (settings.status === 'fulfilled') downloads = settings.value;
	}

	$effect(() => {
		void refresh();
	});

	// Of the drive, from 0 to 1. Something that is there shows also when it is very small.
	function share(bytes: number | null | undefined): number | undefined {
		return bytes == null || capacity <= 0 ? undefined : Math.max(bytes > 0 ? 0.005 : 0, bytes / capacity);
	}

	// With values: the task saves them, so an error shows in their row.
	async function run(task: () => Promise<void>, values: Partial<typeof usual> | null = null) {
		if (busy) return;
		busy = true;
		try {
			await task();
		} catch (reason) {
			if (values) marks.failed(values, errorText(describeError(reason, i18n.locale)));
			else actions.error(reason);
			switchKey++;
		} finally {
			busy = false;
		}
	}

	const rescan = () =>
		run(async () => {
			const before = new Set((live.library?.models ?? []).map((model) => model.id));
			const library = await api.getLibrary(true);
			live.apply('library', library);
			const found = library.models.filter((model) => !before.has(model.id)).length;
			await refresh();
			const foundText = found > 0 ? i18n.t('storage.foundSome', { count: found }) : i18n.t('storage.foundNone');
			toast.show(i18n.t('storage.rescanned', { count: folders.length, found: foundText }));
		});

	const addFolder = () =>
		run(async () => {
			const chosen = await api.browseFolder();
			if (chosen.cancelled || !chosen.path) return;
			const result = await api.addModelFolder(chosen.path);
			live.apply('library', await api.getLibrary());
			await refresh();
			toast.say(i18n.t(result.listed ? 'add.folderListed' : 'add.folderAdded', { count: result.models }));
		});

	const removeFolder = (folder: ModelFolder) =>
		run(async () => {
			await api.removeModelFolder(folder.path);
			live.apply('library', await api.getLibrary());
			await refresh();
			toast.say(i18n.t('storage.folderRemoved'));
		});

	const changeDownloadFolder = () =>
		run(async () => {
			const chosen = await api.browseFolder();
			if (chosen.cancelled || !chosen.path) return;
			downloads = await api.setDownloadSettings({ directory: chosen.path });
			marks.saved({ directory: chosen.path });
		});

	const setDownloads = (patch: Partial<Pick<DownloadSettings, 'verify' | 'huggingface' | 'directory'>>) =>
		run(async () => {
			downloads = await api.setDownloadSettings(patch);
			marks.saved(patch);
		}, patch);

	// The same values as a new installation (tools/sparkmoe/downloads.cpp and router_config in sparkmoe.cpp).
	const usual = { verify: true, huggingface: true, directory: '', prompt_disk_cache: true, prompt_disk_cache_gib: 16 };
	const marks = useRowMarks<typeof usual>(
		() => downloads && config && { ...downloads, directory: downloads.custom_directory ? downloads.directory : '', prompt_disk_cache: config.prompt_disk_cache, prompt_disk_cache_gib: config.prompt_disk_cache_gib },
		() => usual,
		({ prompt_disk_cache, prompt_disk_cache_gib, ...patch }) => (prompt_disk_cache !== undefined ? setCache({ prompt_disk_cache }) : prompt_disk_cache_gib !== undefined ? setCache({ prompt_disk_cache_gib }) : setDownloads(patch))
	);

	const connect = () =>
		run(async () => {
			const value = token.trim();
			if (!value) return;
			downloads = await api.connectAccount(value);
			token = '';
			toast.say(i18n.t('storage.connected'));
		});

	const disconnect = () =>
		run(async () => {
			downloads = await api.disconnectAccount();
			toast.say(i18n.t('storage.disconnected'));
		});

	// The chat cache settings belong to the model server; they take effect when it restarts.
	const setCache = (patch: Partial<Pick<RouterConfig, 'prompt_disk_cache' | 'prompt_disk_cache_gib'>>) =>
		run(async () => {
			const revision = live.status?.revision;
			if (revision === undefined) return;
			try {
				const result = await api.setConfig(patch, revision);
				live.apply('status', result.status);
				marks.saved(patch);
			} catch (reason) {
				if (reason instanceof ApiError && reason.status === 409) live.apply('status', await api.getStatus());
				throw reason;
			}
		}, patch);

	const clearCache = () =>
		run(async () => {
			const before = storage?.prompt_cache_bytes ?? 0;
			const result = await api.clearPromptCache();
			await refresh();
			toast.show(i18n.t('storage.cleared', { size: formatBytes(i18n.locale, Math.max(0, before - result.used_mib * 1024 * 1024)) }));
		});

	const restart = () =>
		run(async () => {
			const result = await restartServer(i18n.t, i18n.locale, config?.manager_port ?? 0);
			toast.show(result.text, result.failed ? { tone: 'error' } : {});
		});
</script>

<div class="spanel-inner" data-panel="storage">
	<header class="spanel-head">
		<h2>{i18n.t('settings.storage')}</h2>
	</header>

	<div class="card drive">
		<h3>{drive ? i18n.t('storage.drive', { drive }) : i18n.t('storage.driveUnknown')}</h3>
		<div class="kv-rows">
			<div>
				<div class="range-row"><span>{i18n.t('storage.models')}</span><output>{formatBytes(i18n.locale, storage?.models_bytes ?? 0)}</output></div>
				<div class="meter"><Fill value={share(storage?.models_bytes)} /></div>
			</div>
			<div>
				<div class="range-row"><span>{i18n.t('storage.promptCache')}</span><output>{formatBytes(i18n.locale, storage?.prompt_cache_bytes ?? 0)}</output></div>
				<div class="meter"><Fill value={share(storage?.prompt_cache_bytes)} /></div>
			</div>
			<div>
				<div class="range-row"><span>{i18n.t('storage.conversations')}</span><output>{storage?.conversations_bytes == null ? '-' : formatBytes(i18n.locale, storage.conversations_bytes)}</output></div>
				<div class="meter"><Fill value={share(storage?.conversations_bytes)} /></div>
			</div>
		</div>
		{#if storage?.drive}
			<div class="muted free">{i18n.t('storage.free', { free: formatBytes(i18n.locale, storage.drive.free_bytes), total: formatBytes(i18n.locale, storage.drive.capacity_bytes) })}</div>
		{/if}
	</div>

	<SettingGroup title={i18n.t('storage.folders')}>
		{#snippet end()}<Button size="sm" icon="refresh" disabled={busy} onclick={() => void rescan()}>{i18n.t('storage.rescan')}</Button>{/snippet}
		{#each folders as folder (folder.path)}
			<SettingRow icon="folder" mono title={folder.path} description={folder.exists ? i18n.t('storage.folderModels', { count: folder.models }) : i18n.t('storage.folderMissing')}>
				{#snippet control()}
					<IconButton size="sm" icon="external" label={i18n.t('storage.openFolder')} disabled={!folder.exists} onclick={() => void actions.reveal(folder.path)} />
					<IconButton size="sm" icon="x" label={i18n.t('storage.removeFolder')} disabled={busy} onclick={() => void removeFolder(folder)} />
				{/snippet}
			</SettingRow>
		{/each}
		<SettingRow icon="plus" title={i18n.t('storage.addFolder')} {...explain('storage.addFolderDesc')}>
			{#snippet control()}<Button size="sm" disabled={busy} onclick={() => void addFolder()}>{i18n.t('storage.chooseFolder')}</Button>{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('storage.downloads')}>
		<SettingRow icon="download" title={i18n.t('storage.downloadFolder')} {...marks.row('directory')}>
			{#snippet extra()}<bdi class="mono-in">{downloads?.directory ?? ''}</bdi>{/snippet}
			{#snippet control({ titleId })}<Button size="sm" aria-describedby={titleId} disabled={busy || !downloads} onclick={() => void changeDownloadFolder()}>{i18n.t('storage.change')}</Button>{/snippet}
		</SettingRow>
		{#key switchKey}
			<SettingRow icon="check" title={i18n.t('storage.verify')} {...explain('storage.verifyDesc')} {...marks.row('verify')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={downloads?.verify ?? true} disabled={!downloads} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void setDownloads({ verify: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="globe" title={i18n.t('storage.huggingface')} {...explain('storage.huggingfaceDesc')} {...marks.row('huggingface')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={downloads?.huggingface ?? true} disabled={!downloads} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void setDownloads({ huggingface: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
		<SettingRow icon="key" min="advanced" title={i18n.t('storage.account')} {...downloads?.account.connected ? { description: i18n.t('storage.accountConnected', { name: downloads.account.name }) } : explain('storage.accountDesc')}>
			{#snippet control()}
				{#if downloads?.account.connected}
					<Button size="sm" disabled={busy} onclick={() => void disconnect()}>{i18n.t('storage.disconnect')}</Button>
				{:else}
					<TextField variant="mono" type="password" class="token" placeholder={i18n.t('storage.tokenPlaceholder')} aria-label={i18n.t('storage.token')} autocomplete="off" disabled={!downloads?.huggingface} bind:value={token} onkeydown={(event) => event.key === 'Enter' && void connect()} />
					<Button size="sm" disabled={busy || !token.trim()} onclick={() => void connect()}>{i18n.t('storage.connect')}</Button>
				{/if}
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('storage.diskCache')}>
		{#key switchKey}
			<SettingRow icon="db" title={i18n.t('storage.diskCacheOn')} {...explain('storage.diskCacheOnDesc')} {...marks.row('prompt_disk_cache')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={config?.prompt_disk_cache ?? true} disabled={!config} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void setCache({ prompt_disk_cache: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
		<SettingRow icon="drive" title={i18n.t('storage.diskCacheMax')} {...explain('storage.diskCacheMaxDesc', { used: formatBytes(i18n.locale, storage?.prompt_cache_bytes ?? 0), max: formatBytes(i18n.locale, cacheMax) })} {...marks.row('prompt_disk_cache_gib')}>
			{#snippet extra()}
				<div class="meter cache-meter"><Fill value={storage && storage.prompt_cache_bytes / cacheMax} /></div>
			{/snippet}
			{#snippet control()}
				<NumberInput value={config?.prompt_disk_cache_gib ?? 16} min={1} max={1024} label={i18n.t('storage.diskCacheMaxLabel')} disabled={!config} onCommit={(value) => void setCache({ prompt_disk_cache_gib: value })} />
				<span class="muted">{i18n.t('storage.gb')}</span>
				<Button size="sm" disabled={busy || !storage?.prompt_cache_entries} onclick={() => void clearCache()}>{i18n.t('storage.clear')}</Button>
			{/snippet}
		</SettingRow>
	</SettingGroup>
	<FloatBar>
		{#if live.status?.pending}
			<div class="banner" role="status" in:pop out:pop>
				<Icon name="info" />
				<span class="grow">{i18n.t('storage.pending')}</span>
				<Button size="sm" variant="primary" disabled={busy} onclick={() => void restart()}>{i18n.t('storage.restart')}</Button>
			</div>
		{/if}
	</FloatBar>
</div>

<style>
	.drive { margin-top: 20px; }
	.kv-rows .range-row { margin-bottom: 4px; }
	.free { font-size: 13px; margin-top: 10px; }
	.cache-meter { margin-top: 8px; max-width: 320px; }
	:global(.srow-ctrl .token) { width: 200px; }
</style>
