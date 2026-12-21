<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';

	interface Props extends Omit<ComponentProps<typeof Switch>, 'onchange'> {
		checked: boolean;
		onToggle: (value: boolean) => Promise<unknown>;
	}

	let { checked, onToggle, ...props }: Props = $props();
	let value = $state(false);
	let sequence = 0;
	let pending = 0;

	$effect.pre(() => {
		const confirmed = checked;
		if (!pending) value = confirmed;
	});

	async function change(event: Event & { currentTarget: HTMLInputElement }) {
		const id = ++sequence;
		pending++;
		try {
			await onToggle(event.currentTarget.checked);
		} catch {
			// The caller displays the save error. Restore the confirmed value below.
		} finally {
			pending--;
			if (id === sequence || pending === 0) value = checked;
		}
	}
</script>

<Switch {...props} bind:checked={value} onchange={change} />
