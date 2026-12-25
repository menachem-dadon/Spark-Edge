<script lang="ts">
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { SettingsChange, SettingsPreview } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { restartServer } from '$lib/features/server/restart';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';

	// What a settings file would change (4.9), before anything changes. "Replace" applies it; closing changes nothing.
	interface Props {
		preview: SettingsPreview | null;
	}

	let { preview = $bindable() }: Props = $props();
	const i18n = useI18n();
	const toast = useToast();
	let applying = $state(false);

	const groups: Record<SettingsChange['group'], MessageKey> = {
		application: 'import.groupApplication',
		server: 'import.groupServer',
		models: 'import.groupModels',
		profiles: 'import.groupProfiles',
		ui: 'import.groupUi',
		downloads: 'import.groupDownloads',
		mcp: 'import.groupMcp',
		keys: 'import.groupKeys'
	};

	// A value as one short line. A whole object (a model profile, a server) shows as "added".
	function shown(value: unknown): string {
		if (value === null || value === undefined || value === '') return i18n.t('import.empty');
		if (typeof value === 'boolean') return i18n.t(value ? 'import.on' : 'import.off');
		const text = typeof value === 'string' ? value : JSON.stringify(value);
		return text.length > 60 ? `${text.slice(0, 57)}...` : text;
	}

	function line(change: SettingsChange): string {
		if (change.from === null && change.to === null) return i18n.t('import.added');
		if (change.group === 'keys' && typeof change.to === 'number') return i18n.t('import.keysAdded', { count: change.to });
		return i18n.t('import.change', { from: shown(change.from), to: shown(change.to) });
	}

	async function restart() {
		const result = await restartServer(i18n.t, i18n.locale, Number(location.port) || 0);
		toast.show(result.text, { tone: result.failed ? 'error' : 'success' });
	}

	async function apply() {
		if (!preview || applying) return;
		applying = true;
		try {
			const result = await api.applySettingsImport(preview.token);
			const failed = result.skipped.length;
			const done = failed ? i18n.t('import.appliedPartly', { count: result.changes.length, failed }) : i18n.t('import.applied', { count: result.changes.length });
			// One toast at a time, so the request to restart is in the same toast, with the button that does it.
			if (result.restart) toast.show(`${done} ${i18n.t('import.restart')}`, { action: { label: i18n.t('server.restart'), run: () => void restart() } });
			else toast.show(done);
			preview = null;
		} catch (reason) {
			toast.show(i18n.t('import.failed', { error: errorText(describeError(reason, i18n.locale)) }), { tone: 'error' });
		} finally {
			applying = false;
		}
	}
</script>

<Dialog open={preview !== null} size="large" title={i18n.t('import.title')} onOpenChange={(open) => !open && (preview = null)}>
	{#if preview}
		<p class="file"><Icon name="file" /><bdi class="mono-in">{preview.name}</bdi>{#if preview.created}<span class="muted">{i18n.t('import.created', { date: preview.created.slice(0, 10) })}</span>{/if}</p>
		{#if preview.changes.length === 0}
			<p class="muted">{i18n.t('import.nothing')}</p>
		{:else}
			<p class="lead">{i18n.t('import.lead', { count: preview.changes.length })}</p>
			<ul class="changes" data-changes>
				{#each preview.changes as change, index (index)}
					<li><span class="g">{i18n.t(groups[change.group])}</span><bdi class="k">{change.key}</bdi><span class="v">{line(change)}</span></li>
				{/each}
			</ul>
		{/if}
		{#if preview.skipped.length}
			<p class="lead">{i18n.t('import.skippedLead', { count: preview.skipped.length })}</p>
			<ul class="changes skipped">
				{#each preview.skipped as item, index (index)}
					<li><span class="g">{item.group in groups ? i18n.t(groups[item.group as SettingsChange['group']]) : item.group}</span><bdi class="k">{item.key}</bdi><span class="v">{item.reason}</span></li>
				{/each}
			</ul>
		{/if}
		{#if preview.secrets}<div class="callout info note"><Icon name="key" /><div class="grow">{i18n.t('import.secrets')}</div></div>{/if}
		{#if preview.restart}<div class="callout info note"><Icon name="refresh" /><div class="grow">{i18n.t('import.restartNote')}</div></div>{/if}
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (preview = null)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={applying || !preview?.changes.length} onclick={() => void apply()}>{i18n.t('import.replace')}</Button>
	{/snippet}
</Dialog>

<style>
	.file { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; font-size: 13px; }
	.file .muted { margin-inline-start: auto; font-size: 12.5px; }
	.lead { margin: 12px 0 8px; font-size: 13.5px; }
	.changes { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 280px; overflow: auto; }
	.changes li { display: grid; grid-template-columns: 110px minmax(0, 1fr) minmax(0, 1.4fr); gap: 10px; align-items: baseline; font-size: 12.5px; padding: 6px 10px; border-radius: 8px; background: var(--surface-2); }
	.changes .g { color: var(--text-2); }
	.changes .k { font-family: var(--font-mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.changes .v { overflow-wrap: anywhere; }
	.skipped li { background: var(--warning-soft); }
	.note { margin-top: 12px; }
</style>
