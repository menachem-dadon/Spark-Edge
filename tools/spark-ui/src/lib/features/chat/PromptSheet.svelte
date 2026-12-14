<script lang="ts">
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ServerPrompt } from './suggest';

	// The values that a prompt of an MCP server asks for, with the suggestions of the server.
	interface Props {
		chosen: ServerPrompt | null;
		onClose: () => void;
		onInsert: (chosen: ServerPrompt, values: Record<string, string>) => void;
	}

	let { chosen, onClose, onInsert }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	let values = $state<Record<string, string>>({});
	let suggestions = $state<Record<string, string[]>>({});
	let asking: ReturnType<typeof setTimeout> | undefined;

	const list = $derived(chosen?.prompt.arguments ?? []);
	const ready = $derived(list.every((item) => !item.required || values[item.name]?.trim()));

	$effect.pre(() => {
		void chosen;
		values = {};
		suggestions = {};
	});

	function typed(name: string, value: string) {
		values = { ...values, [name]: value };
		clearTimeout(asking);
		const from = chosen;
		if (!from) return;
		asking = setTimeout(() => {
			api.completeMcp(from.server.id, { type: 'ref/prompt', name: from.prompt.name }, { name, value }).then(
				(answer) => (suggestions = { ...suggestions, [name]: answer.completion?.values ?? [] }),
				() => undefined
			);
		}, 250);
	}

	function insert(event: SubmitEvent | null = null) {
		event?.preventDefault();
		if (chosen && ready) onInsert(chosen, Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim())));
	}
</script>

<Sheet open={chosen !== null} title={i18n.t('slash.fill', { name: chosen?.prompt.title || chosen?.prompt.name || '' })} onOpenChange={(open) => !open && onClose()}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="plug" /></span>{/snippet}
	{#if chosen}
		{#if chosen.prompt.description}<p class="about">{chosen.prompt.description}</p>{/if}
		<form id="{uid}-form" onsubmit={insert}>
			{#each list as item, index (item.name)}
				<FormField label={item.required ? i18n.t('slash.requiredField', { name: item.name }) : item.name} hint={item.description}>
					{#snippet children({ id, hintId })}
						<TextField {id} aria-describedby={hintId} required={item.required} list="{uid}-{index}" value={values[item.name] ?? ''} oninput={(event) => typed(item.name, event.currentTarget.value)} />
						<datalist id="{uid}-{index}">{#each suggestions[item.name] ?? [] as value (value)}<option {value}></option>{/each}</datalist>
					{/snippet}
				</FormField>
			{/each}
		</form>
	{/if}
	{#snippet footer()}
		<span class="grow"></span>
		<Button variant="ghost" onclick={onClose}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!ready} onclick={() => insert()}>{i18n.t('slash.insert')}</Button>
	{/snippet}
</Sheet>

<style>
	.about { margin: 0; line-height: 1.6; color: var(--text-2); font-size: 13px; }
	form { display: grid; gap: 14px; }
</style>
