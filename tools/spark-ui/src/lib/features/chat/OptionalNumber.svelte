<script lang="ts">
	import TextField from '$lib/design-system/components/TextField.svelte';

	// A number that may stay empty: empty means "the engine decides", and the box shows the engine's value faded.
	interface Props {
		value: number | null;
		placeholder: string;
		min: number;
		max: number;
		decimal?: boolean;
		label?: string;
		labelledby?: string;
		describedby?: string;
		// What some of the values mean. The field is as wide as its longest words, also while it shows another value.
		says?: Readonly<Record<number, string>>;
		onCommit: (value: number | null) => void;
	}

	let { value, placeholder, min, max, decimal = false, label, labelledby, describedby, says, onCommit }: Props = $props();
	let text = $state('');

	$effect.pre(() => {
		text = value === null ? '' : String(value);
	});

	// Saves on Enter or when the box loses focus. A value outside the range goes back to the saved one.
	function commit() {
		const trimmed = text.trim();
		if (trimmed === '') {
			if (value !== null) onCommit(null);
			return;
		}
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed) || (!decimal && !Number.isInteger(parsed)) || parsed < min || parsed > max) {
			text = value === null ? '' : String(value);
			return;
		}
		if (parsed !== value) onCommit(parsed);
	}
</script>

<TextField
	variant="num"
	class={says && 'says'}
	says={value === null ? undefined : says?.[value]}
	inputmode={decimal ? 'decimal' : 'numeric'}
	{placeholder}
	aria-label={label}
	aria-labelledby={labelledby}
	aria-describedby={describedby}
	bind:value={text}
	onchange={commit}
	onkeydown={(event) => event.key === 'Enter' && commit()}
/>
