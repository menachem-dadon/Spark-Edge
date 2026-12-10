<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const live = useLive();
	const i18n = useI18n();
</script>

{#if live.connection === 'unavailable'}
	<div class="unavailable" role="alert">
		<div class="empty">
			<div>
				<Hive rings={2} size={9} gap={2} width={92} height={84} lit="ambient" />
				<h2>{i18n.t('connection.unavailableTitle')}</h2>
				<p>{i18n.t('connection.unavailableBody')}</p>
				<div class="actions"><Button icon="refresh" onclick={() => live.reconnect()}>{i18n.t('connection.retry')}</Button></div>
			</div>
		</div>
	</div>
{:else if live.connection === 'reconnecting'}
	<div class="banner" role="status"><span class="gen-dot" aria-hidden="true"></span>{i18n.t('connection.reconnecting')}</div>
{/if}

<style>
	.unavailable { position: absolute; inset: 0; z-index: 20; background: var(--layer); }
	.actions { margin-top: 18px; display: flex; justify-content: center; }
	.banner { position: absolute; inset-block-start: 10px; inset-inline: 0; margin-inline: auto; width: max-content; max-width: calc(100% - 32px); z-index: 20; display: flex; align-items: center; gap: 10px; padding-block: 8px; padding-inline: 12px 14px; border-radius: 999px; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow); font-size: 13px; }
</style>
