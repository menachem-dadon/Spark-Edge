<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import { saveApplication } from '$lib/features/settings/save';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Once after Spark Edge moved to its new port (wave UI-8.1): the new address, until it is closed in one of the windows.
	let { url, onCopy }: { url: string; onCopy: () => void } = $props();
	const live = useLive();
	const i18n = useI18n();
	const old = $derived(live.application?.port_notice ?? 0);
	let closing = $state(false);

	async function close() {
		closing = true;
		try {
			await saveApplication(live, { port_notice: 0 });
		} catch {
			// it shows again with the next start
		} finally {
			closing = false;
		}
	}
</script>

{#if old}
	<div class="port-notice" role="status" data-port-notice>
		<p>{i18n.t('portNotice.text', { url, old })}</p>
		<div class="port-actions">
			<Button icon="copy" onclick={onCopy}>{i18n.t('portNotice.copy')}</Button>
			<Button variant="primary" disabled={closing} onclick={() => void close()}>{i18n.t('portNotice.close')}</Button>
		</div>
	</div>
{/if}

<style>
	.port-notice { position: absolute; inset-block-start: 10px; inset-inline: 0; margin-inline: auto; width: min(560px, calc(100% - 32px)); z-index: 19; padding: 12px 14px; border-radius: var(--r-s); background: var(--float); border: 1px solid transparent; box-shadow: var(--float-shadow); font-size: 13px; }
	.port-notice p { margin: 0 0 10px; overflow-wrap: anywhere; }
	.port-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
</style>
