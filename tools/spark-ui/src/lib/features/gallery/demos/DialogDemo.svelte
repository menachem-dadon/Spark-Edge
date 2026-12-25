<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let open = $state(false);
	let model = $state('qwen4');
</script>

<Button icon="link" onclick={() => (open = true)}>{i18n.t('gallery.openDialog')}</Button>

<Dialog bind:open title={i18n.t('gallery.dialogTitle')}>
	{#snippet tile()}<span class="app-tile on" aria-hidden="true">C</span>{/snippet}
	<FormField label={i18n.t('gallery.dialogModel')} hint={i18n.t('gallery.dialogModelHint')}>
		{#snippet children({ id, hintId })}
			<Select
				{id}
				block
				aria-describedby={hintId}
				bind:value={model}
				options={[
					{ value: 'qwen4', label: 'Qwen4-35B-A3B' },
					{ value: 'qwen36', label: 'Qwen3.6-35B-A3B' },
					{ value: 'gemma4', label: 'Gemma 4 12B' }
				]}
			/>
		{/snippet}
	</FormField>
	{#snippet footer()}
		<Button disabled>{i18n.t('common.back')}</Button><span class="grow"></span><Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button><Button variant="primary" onclick={() => (open = false)}>{i18n.t('common.next')}</Button>
	{/snippet}
</Dialog>

<style>
	.app-tile { width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center; font-weight: 700; font-size: 15px; background: var(--surface-2); color: var(--text); border: 1px solid var(--border); flex: none; }
	.app-tile.on { background: linear-gradient(160deg, var(--spark-a), var(--spark-b)); color: #fff; border-color: transparent; }
</style>
