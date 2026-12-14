<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { readTransfer, type TransferItem } from '$lib/features/chat/transfer';
	import TransferSheet from '$lib/features/chat/TransferSheet.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Settings > Privacy and data. The export and import of conversations (3.30) are here now; the rest comes with UI-7.
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	let mode = $state<{ kind: 'export' } | { kind: 'import'; items: TransferItem[] } | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let reading = $state(false);

	// The list of conversations is read when a screen needs it.
	$effect(() => {
		if (live.ui) void chat.start();
	});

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
</script>

<div class="spanel-inner" data-panel="privacy">
	<h2>{i18n.t('settings.privacy')}</h2>
	<div class="page-sub">{i18n.t('data.sub')}</div>
	<div class="callout ok local"><Icon name="lock" /><div><b>{i18n.t('data.localTitle')}</b>{' '}{i18n.t('data.local')}</div></div>
	<SettingGroup title={i18n.t('data.conversations')}>
		<SettingRow icon="download" title={i18n.t('data.transfer')} description={i18n.t('data.transferDesc')}>
			{#snippet control()}
				<Button size="sm" onclick={() => (mode = { kind: 'export' })}>{i18n.t('data.export')}</Button>
				<Button size="sm" variant="ghost" disabled={reading} onclick={() => picker?.click()}>{i18n.t('data.import')}</Button>
				<input bind:this={picker} type="file" accept=".jsonl,.json,.zip" hidden data-import onchange={(event) => void picked(event)} />
			{/snippet}
		</SettingRow>
	</SettingGroup>
	<div class="callout info local"><Icon name="clock" /><div class="grow">{i18n.t('data.soon')}</div></div>
</div>
<TransferSheet {mode} onClose={() => (mode = null)} />

<style>
	.local { margin-top: 20px; }
</style>
