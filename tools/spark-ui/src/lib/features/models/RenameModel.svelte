<script lang="ts">
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import FormPopover from '$lib/design-system/components/FormPopover.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { fileNameOf } from './model-names';

	// The new name of a model, in a small form beside its row.
	interface Props {
		model: LibraryModel | null;
		actions: ModelActions;
	}

	let { model = $bindable(null), actions }: Props = $props();
	const i18n = useI18n();
	const kept = lasting(() => model);
	const shown = $derived(kept.value);
	let name = $state('');
	let anchor = $state<HTMLElement | null>(null);

	$effect.pre(() => {
		if (!model) return;
		name = model.display_name;
		const row = document.querySelector<HTMLElement>(`[data-model="${CSS.escape(model.id)}"]`);
		anchor = row?.querySelector<HTMLElement>('[data-model-name]') ?? row;
	});

	async function save() {
		const value = name.trim();
		if (!model || !value) return;
		if (value === model.display_name || (await actions.rename(model, value))) model = null;
	}
</script>

<FormPopover open={model !== null} title={i18n.t('model.menuRename')} {anchor} width={420} onOpenChange={(value) => !value && (model = null)}>
	<FormField label={i18n.t('model.renameLabel')}>
		{#snippet children({ id })}
			<TextField {id} maxlength={160} bind:value={name} onkeydown={(event) => event.key === 'Enter' && void save()} />
		{/snippet}
	</FormField>
	{#if shown}
		<p class="muted file"><bdi>{i18n.t('model.renameFile', { file: fileNameOf(shown.path) })}</bdi></p>
		{#if shown.auto_name && name.trim() !== shown.auto_name}
			<Button size="sm" variant="ghost" icon="refresh" onclick={() => (name = shown.auto_name ?? name)}>{i18n.t('model.renameAuto', { name: shown.auto_name })}</Button>
		{/if}
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (model = null)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!name.trim()} onclick={() => void save()}>{i18n.t('common.save')}</Button>
	{/snippet}
</FormPopover>

<style>
	.file { margin: 0; font-size: 12.5px; overflow-wrap: anywhere; }
</style>
