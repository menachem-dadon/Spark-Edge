<script lang="ts">
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import FormPopover from '$lib/design-system/components/FormPopover.svelte';
	import SuggestField from '$lib/design-system/components/SuggestField.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ServerPrompt } from './suggest';

	// The values that a prompt of an MCP server asks for, with the suggestions of the server. The form stands
	// beside the message box.
	interface Props {
		chosen: ServerPrompt | null;
		anchor: HTMLElement | null;
		onClose: () => void;
		onInsert: (chosen: ServerPrompt, values: Record<string, string>) => void;
		onCloseFocus: () => boolean;
	}

	let { chosen: asked, anchor, onClose, onInsert, onCloseFocus }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	let values = $state<Record<string, string>>({});
	let suggestions = $state<Record<string, string[]>>({});
	const shown = lasting(() => asked);
	const chosen = $derived(shown.value);
	let asking: ReturnType<typeof setTimeout> | undefined;

	const list = $derived(chosen?.prompt.arguments ?? []);
	const ready = $derived(list.every((item) => !item.required || values[item.name]?.trim()));

	$effect.pre(() => {
		if (!asked) return;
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

<FormPopover open={asked !== null} title={i18n.t('slash.fill', { name: chosen?.prompt.title || chosen?.prompt.name || '' })} {anchor} side="top" width={440} onOpenChange={(open) => !open && onClose()} {onCloseFocus}>
	{#if chosen}
		{#if chosen.prompt.description}<p class="about">{chosen.prompt.description}</p>{/if}
		<form id="{uid}-form" onsubmit={insert}>
			{#each list as item, index (item.name)}
				<FormField label={item.required ? i18n.t('slash.requiredField', { name: item.name }) : item.name} hint={item.description}>
					{#snippet children({ id, hintId })}
						<SuggestField {id} aria-describedby={hintId} required={item.required} value={values[item.name] ?? ''} suggestions={suggestions[item.name] ?? []} onType={(value) => typed(item.name, value)} />
					{/snippet}
				</FormField>
			{/each}
		</form>
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={onClose}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!ready} onclick={() => insert()}>{i18n.t('slash.insert')}</Button>
	{/snippet}
</FormPopover>

<style>
	.about { margin: 0; line-height: 1.6; color: var(--text-2); font-size: 13px; }
	form { display: grid; gap: 14px; }
</style>
