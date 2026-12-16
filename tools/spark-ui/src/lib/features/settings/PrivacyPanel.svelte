<script lang="ts">
	import { api, type ApplicationPatch } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { SettingsPreview } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { readTransfer, type TransferItem } from '$lib/features/chat/transfer';
	import TransferSheet from '$lib/features/chat/TransferSheet.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { day, moment } from '$lib/time';
	import { saveApplication } from './save';
	import SettingsImportSheet from './SettingsImportSheet.svelte';

	// Settings > Privacy and data: the conversations and their backups (15.10), the settings file (4.9), the logs and
	// the update check, and deletion.
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();
	let mode = $state<{ kind: 'export' } | { kind: 'import'; items: TransferItem[] } | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let reading = $state(false);
	let includeSecrets = $state(false);
	let preview = $state<SettingsPreview | null>(null);
	let busy = $state('');
	let confirmDelete = $state(false);
	let confirmReset = $state(false);
	let switchKey = $state(0);

	const app = $derived(live.application);
	const backup = $derived(app?.backup_status);
	// What the import from the old UI did, kept with the UI preferences (3.2).
	const imported = $derived.by(() => {
		const flag = live.ui?.values.chatImport;
		if (!flag || typeof flag !== 'object') return null;
		const value = flag as Partial<{ at: number; conversations: number; messages: number; expectedConversations: number }>;
		return { at: value.at ?? 0, conversations: value.conversations ?? 0, messages: value.messages ?? 0, expected: value.expectedConversations ?? 0 };
	});
	const retention = $derived([
		{ value: '7', label: i18n.t('data.days', { count: 7 }) },
		{ value: '3', label: i18n.t('data.days', { count: 3 }) },
		{ value: '30', label: i18n.t('data.days', { count: 30 }) }
	]);

	// The list of conversations is read when a screen needs it.
	$effect(() => {
		if (live.ui) void chat.start();
	});

	function failure(reason: unknown): string {
		return errorText(describeError(reason, i18n.locale));
	}

	async function run(name: string, task: () => Promise<void>) {
		if (busy) return;
		busy = name;
		try {
			await task();
		} catch (reason) {
			toast.show(i18n.t('settings.saveFailed', { error: failure(reason) }), { tone: 'error' });
			switchKey++;
		} finally {
			busy = '';
		}
	}

	const save = (patch: Omit<ApplicationPatch, 'revision'>) => run('save', async () => void (await saveApplication(live, patch)));

	async function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		reading = true;
		try {
			const items = await readTransfer(file);
			if (items.length) mode = { kind: 'import', items };
			else toast.show(i18n.t('data.importBad', { file: file.name }), { tone: 'error' });
		} catch (reason) {
			toast.show(i18n.t('data.importFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			reading = false;
		}
	}

	// Turning the backup on without a folder asks for the folder first.
	const setBackup = (on: boolean) =>
		run('backup', async () => {
			if (on && !app?.backup_directory) {
				const chosen = await api.browseFolder('backup');
				if (chosen.cancelled || !chosen.path) {
					switchKey++;
					return;
				}
				await saveApplication(live, { backup_enabled: true, backup_directory: chosen.path });
				toast.show(i18n.t('data.backupOn'));
				return;
			}
			await saveApplication(live, { backup_enabled: on });
		});

	const changeBackupFolder = () =>
		run('backup', async () => {
			const chosen = await api.browseFolder('backup');
			if (chosen.cancelled || !chosen.path) return;
			await saveApplication(live, { backup_directory: chosen.path });
		});

	const importAgain = () =>
		run('old', async () => {
			const result = await chat.importOldAgain();
			if (result && result.expectedConversations === 0) toast.show(i18n.t('data.oldNone'));
		});

	const exportSettings = () =>
		run('export', async () => {
			const result = await api.exportSettings(includeSecrets);
			toast.show(i18n.t('data.settingsExported', { name: result.name }), { action: { label: i18n.t('data.showFile'), run: () => void actions.reveal(result.path) } });
		});

	const importSettings = () =>
		run('import', async () => {
			const result = await api.importSettings();
			if ('cancelled' in result) return;
			preview = result;
		});

	const deleteAll = () =>
		run('delete', async () => {
			await api.deleteAllConversations();
			await chat.refresh();
			toast.show(i18n.t('data.deletedAll'));
		});

	const reset = () =>
		run('reset', async () => {
			const result = await api.resetSettings();
			live.apply('application', await api.getApplication());
			live.apply('ui', await api.getUiPreferences());
			toast.show(result.restart ? i18n.t('data.resetRestart') : i18n.t('data.resetDone'));
		});
</script>

<div class="spanel-inner" data-panel="privacy">
	<header class="spanel-head">
		<h2>{i18n.t('settings.privacy')}</h2>
		<div class="page-sub">{i18n.t('data.sub')}</div>
	</header>
	<div class="callout ok local"><Icon name="lock" /><div><b>{i18n.t('data.localTitle')}</b>{' '}{i18n.t('data.local')}</div></div>

	<SettingGroup title={i18n.t('data.conversations')}>
		<SettingRow icon="download" title={i18n.t('data.transfer')} description={i18n.t('data.transferDesc')}>
			{#snippet control()}
				<Button size="sm" onclick={() => (mode = { kind: 'export' })}>{i18n.t('data.export')}</Button>
				<Button size="sm" variant="ghost" disabled={reading} onclick={() => picker?.click()}>{i18n.t('data.import')}</Button>
				<input bind:this={picker} type="file" accept=".jsonl,.json,.zip" hidden data-import onchange={(event) => void picked(event)} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="clock" title={i18n.t('data.backup')} description={i18n.t('data.backupDesc')}>
			{#snippet extra()}
				{#if app?.backup_directory}
					<span class="backup" data-backup-status>
						<bdi class="mono-in">{app.backup_directory}</bdi>
						{#if backup?.running}
							<span>{i18n.t('data.backupRunning')}</span>
						{:else if backup?.error}
							<span class="warn-text">{i18n.t('data.backupFailed', { error: backup.error })}</span>
						{:else if backup?.last_ms}
							<span>{i18n.t('data.backupLast', { when: moment(i18n.locale, i18n.t, backup.last_ms) })}</span>
						{/if}
						<LinkButton disabled={busy !== ''} onclick={() => void changeBackupFolder()}>{i18n.t('data.backupFolder')}</LinkButton>
						{#if backup?.file}<LinkButton onclick={() => void actions.reveal(backup.file)}>{i18n.t('data.showFile')}</LinkButton>{/if}
					</span>
				{/if}
			{/snippet}
			{#snippet control(ids)}
				{#key switchKey}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={app?.backup_enabled ?? false} disabled={!app || busy !== ''} onchange={(event) => void setBackup(event.currentTarget.checked)} />
				{/key}
			{/snippet}
		</SettingRow>
		<SettingRow icon="trash" title={i18n.t('data.bin')} description={i18n.t('data.binDesc')}>
			{#snippet titleExtra()}<span class="soon-tag">{i18n.t('data.binSoon')}</span>{/snippet}
			{#snippet control(ids)}
				<Select disabled options={[{ value: '30', label: i18n.t('data.days', { count: 30 }) }]} value="30" aria-labelledby={ids.titleId} />
				<Button size="sm" disabled>{i18n.t('data.binOpen')}</Button>
			{/snippet}
		</SettingRow>
		<SettingRow
			icon="refresh"
			title={i18n.t('data.old')}
			description={imported
				? imported.expected > 0
					? i18n.t('data.oldDone', { conversations: imported.conversations, messages: formatNumber(i18n.locale, imported.messages, 0), date: day(i18n.locale, i18n.t, imported.at) })
					: i18n.t('data.oldEmpty')
				: i18n.t('data.oldNot')}
		>
			{#snippet control({ titleId })}<Button size="sm" aria-describedby={titleId} disabled={busy !== '' || chat.importing} onclick={() => void importAgain()}>{chat.importing ? i18n.t('data.oldImporting') : i18n.t('data.oldAgain')}</Button>{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('data.settingsFile')} min="advanced">
		<SettingRow icon="settings" title={i18n.t('data.settingsTransfer')} description={i18n.t('data.settingsTransferDesc')}>
			{#snippet control()}
				<label class="check secrets"><input type="checkbox" bind:checked={includeSecrets} />{i18n.t('data.includeSecrets')}</label>
				<Button size="sm" disabled={busy !== ''} onclick={() => void exportSettings()}>{i18n.t('data.export')}</Button>
				<Button size="sm" variant="ghost" disabled={busy !== ''} onclick={() => void importSettings()}>{i18n.t('data.import')}</Button>
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('data.logs')}>
		<SettingRow icon="file" title={i18n.t('data.retention')} description={i18n.t('data.retentionDesc')}>
			{#snippet control(ids)}
				<Select options={retention} value={String(app?.log_retention_days ?? 7)} disabled={!app} aria-labelledby={ids.titleId} aria-describedby={ids.descId} onchange={(value) => void save({ log_retention_days: Number(value) as 3 | 7 | 30 })} />
			{/snippet}
		</SettingRow>
		{#key switchKey}
			<SettingRow icon="eye" min="developer" title={i18n.t('data.logContent')} description={i18n.t('data.logContentDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={app?.log_content ?? false} disabled={!app} onchange={(event) => void save({ log_content: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="globe" title={i18n.t('data.updates')} description={i18n.t('data.updatesDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={app?.update_check ?? true} disabled={!app} onchange={(event) => void save({ update_check: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('data.delete')}>
		<SettingRow icon="trash" title={i18n.t('data.deleteAll')} description={i18n.t('data.deleteAllDesc')}>
			{#snippet control({ titleId })}<Button size="sm" variant="danger" aria-describedby={titleId} disabled={busy !== ''} onclick={() => (confirmDelete = true)}>{i18n.t('data.deleteButton')}</Button>{/snippet}
		</SettingRow>
		<SettingRow icon="refresh" title={i18n.t('data.reset')} description={i18n.t('data.resetDesc')}>
			{#snippet control({ titleId })}<Button size="sm" variant="danger" aria-describedby={titleId} disabled={busy !== ''} onclick={() => (confirmReset = true)}>{i18n.t('data.resetButton')}</Button>{/snippet}
		</SettingRow>
	</SettingGroup>
</div>
<TransferSheet {mode} onClose={() => (mode = null)} />
<SettingsImportSheet bind:preview />
<ConfirmDialog bind:open={confirmDelete} title={i18n.t('data.deleteAllTitle')} confirm={i18n.t('data.deleteAllConfirm')} onConfirm={() => void deleteAll()}>
	{i18n.t('data.deleteAllText', { count: chat.list.length })}
</ConfirmDialog>
<ConfirmDialog bind:open={confirmReset} title={i18n.t('data.resetTitle')} confirm={i18n.t('data.resetConfirm')} onConfirm={() => void reset()}>
	{i18n.t('data.resetText')}
</ConfirmDialog>

<style>
	.local { margin-top: 20px; }
	.backup { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
	.warn-text { color: var(--warning); }
	.secrets { align-items: center; }
	.soon-tag { margin-inline-start: 8px; font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 1px 8px; }
</style>
