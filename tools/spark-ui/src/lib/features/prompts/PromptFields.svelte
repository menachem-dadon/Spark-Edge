<script lang="ts">
	import FormField from '$lib/design-system/components/FormField.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';

	// A field for each variable of a prompt. Enter in a field uses the prompt.
	interface Props {
		names: readonly string[];
		values: Record<string, string>;
		onEnter: () => void;
	}

	let { names, values = $bindable(), onEnter }: Props = $props();

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		onEnter();
	}
</script>

{#each names as name (name)}
	<FormField label={name}>
		{#snippet children({ id })}<TextField {id} dir="auto" autocomplete="off" data-variable value={values[name] ?? ''} oninput={(event) => (values = { ...values, [name]: event.currentTarget.value })} onkeydown={keydown} />{/snippet}
	</FormField>
{/each}
