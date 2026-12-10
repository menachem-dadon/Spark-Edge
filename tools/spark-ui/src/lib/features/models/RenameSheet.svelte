<script lang="ts">
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';

	interface Props {
		model: LibraryModel | null;
		actions: ModelActions;
	}

	let { model = $bindable(null), actions }: Props = $props();
	const i18n = useI18n();
	let name = $state('');
	let open = $state(false);

	$effect(() => {
		open = model !== null;
		if (model) name = model.display_name;
	});

	async function save() {
		const value = name.trim();
		if (!model || !value) return;
		if (value === model.display_name || (await actions.rename(model, value))) model = null;
	}
</script>

<Sheet bind:open title={i18n.t('model.menuRename')} onOpenChange={(value) => !value && (model = null)}>
	<FormField label={i18n.t('model.renameLabel')}>
		{#snippet children({ id })}
			<TextField {id} maxlength={160} bind:value={name} onkeydown={(event) => event.key === 'Enter' && void save()} />
		{/snippet}
	</FormField>
	{#snippet footer()}
		<span class="grow"></span>
		<Button variant="ghost" onclick={() => (model = null)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!name.trim()} onclick={() => void save()}>{i18n.t('common.save')}</Button>
	{/snippet}
</Sheet>
