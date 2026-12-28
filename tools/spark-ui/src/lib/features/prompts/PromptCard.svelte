<script lang="ts">
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import PromptFields from './PromptFields.svelte';
	import PromptText from './PromptText.svelte';
	import type { Prompt } from './types';
	import { fillPrompt, variablesOf } from './variables';

	// One prompt of the library. A prompt with variables asks for them before it goes to the message box.
	interface Props {
		prompt: Prompt;
		onUse: (text: string) => void;
		onEdit: () => void;
		onRemove: () => void;
	}

	let { prompt, onUse, onEdit, onRemove }: Props = $props();
	const i18n = useI18n();
	let filling = $state(false);
	let values = $state<Record<string, string>>({});
	let fields = $state<HTMLElement | null>(null);
	const names = $derived(variablesOf(prompt.text));

	async function use() {
		if (filling || names.length === 0) {
			onUse(fillPrompt(prompt.text, values));
			return;
		}
		filling = true;
		await tick();
		fields?.querySelector<HTMLElement>('input')?.focus();
	}
</script>

<li class="pcard" data-prompt={prompt.id}>
	<div class="top">
		<bdi class="nm">{prompt.name}</bdi>
		<kbd dir="auto">/{prompt.shortcut}</kbd>
		<span class="grow"></span>
		<span class="tag">{i18n.t(`prompts.kind.${prompt.kind}`)}</span>
		{#if !prompt.example}<span class="pill pill-info">{i18n.t('prompts.mine')}</span>{/if}
	</div>
	<div class="text" dir="auto"><PromptText text={prompt.text} /></div>
	{#if filling}<div class="fill" bind:this={fields}><PromptFields {names} bind:values onEnter={() => void use()} /></div>{/if}
	<div class="foot">
		<Button size="sm" variant="primary" aria-label={filling ? undefined : i18n.t('prompts.useOf', { name: prompt.name })} onclick={() => void use()}>{i18n.t(filling ? 'prompts.insert' : 'prompts.use')}</Button>
		<span class="grow"></span>
		<IconButton size="sm" icon="edit" label={i18n.t('prompts.editOf', { name: prompt.name })} data-edit onclick={onEdit} />
		<IconButton size="sm" icon="trash" label={i18n.t('prompts.removeOf', { name: prompt.name })} onclick={onRemove} />
	</div>
</li>

<style>
	.pcard { display: grid; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--r-m); background: var(--surface); }
	.top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.nm { font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
	.grow { flex: 1; }
	.tag { font-size: 12px; color: var(--text-2); }
	.text { font-size: 13px; color: var(--text-2); line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 150px; overflow: auto; }
	.fill { display: grid; gap: 10px; padding: 10px 12px; border-radius: var(--r-s); background: var(--layer); }
	.foot { display: flex; align-items: center; gap: 4px; }
</style>
