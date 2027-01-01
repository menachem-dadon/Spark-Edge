<script lang="ts">
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let query = $state('');
	let connection = $state(i18n.t('gallery.connectionNameValue'));
	let folder = $state('D:\\Projects\\spark-site');
	let model = $state('qwen4');
	let paste = $state(2000);
	let cache = $state('16');
	let prompt = $state(i18n.t('gallery.systemPromptValue'));
	let size = $state(15);
</script>

<div class="demo">
	<TextField search bind:value={query} placeholder={i18n.t('gallery.searchSetting')} aria-label={i18n.t('gallery.searchSetting')} />
	<FormField label={i18n.t('gallery.connectionName')}>
		{#snippet children({ id })}<TextField {id} bind:value={connection} />{/snippet}
	</FormField>
	<FormField label={i18n.t('gallery.projectFolder')} hint={i18n.t('gallery.projectFolderHint')}>
		{#snippet children({ id, hintId })}<TextField {id} variant="mono" bind:value={folder} aria-describedby={hintId} />{/snippet}
	</FormField>
	<div class="pair">
		<FormField label={i18n.t('gallery.defaultModel')}>
			{#snippet children({ id })}
				<Select
					{id}
					bind:value={model}
					options={[
						{ value: 'qwen4', label: 'Qwen4-35B-A3B' },
						{ value: 'gemma4', label: 'Gemma 4 12B' },
						{ value: 'phi5', label: 'Phi-5-mini' }
					]}
				/>
			{/snippet}
		</FormField>
		<FormField label={i18n.t('gallery.pasteLength')}>
			{#snippet children({ id })}<TextField {id} variant="num" type="number" min={0} step={100} bind:value={paste} />{/snippet}
		</FormField>
		<FormField label={i18n.t('storage.diskCacheMax')}>
			{#snippet children({ id })}<TextField {id} variant="num" inputmode="numeric" unit={i18n.t('storage.gb')} bind:value={cache} />{/snippet}
		</FormField>
	</div>
	<FormField label={i18n.t('gallery.systemPrompt')}>
		{#snippet children({ id })}<TextArea {id} bind:value={prompt} />{/snippet}
	</FormField>
	<div class="range">
		<Range label={i18n.t('gallery.textSize')} bind:value={size} min={12} max={20} unit="px" />
	</div>
</div>

<style>
	.demo { display: grid; gap: 16px; }
	.pair { display: flex; flex-wrap: wrap; gap: 16px; }
	.range { max-width: 260px; }
</style>
