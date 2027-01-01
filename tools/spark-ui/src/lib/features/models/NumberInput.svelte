<script lang="ts">
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	interface Props {
		value: number;
		min: number;
		max: number;
		// The value that means "automatic": the box shows it empty, with the word as a placeholder.
		auto?: number;
		// The placeholder of the automatic value, "Automatic" when it is not given (for example "No limit").
		autoText?: string;
		// Decimals are allowed (for a probability); otherwise whole numbers only.
		decimal?: boolean;
		label?: string;
		labelledby?: string;
		describedby?: string;
		disabled?: boolean;
		wide?: boolean;
		// What some of the values mean. The field is as wide as its longest words, also while it shows another value.
		says?: Readonly<Record<number, string>>;
		// What the number counts, such as GB.
		unit?: string;
		onCommit: (value: number) => void;
	}

	let { value, min, max, auto, autoText, decimal = false, label, labelledby, describedby, disabled = false, wide = false, says, unit, onCommit }: Props = $props();
	const i18n = useI18n();
	let text = $state('');

	$effect(() => {
		text = auto !== undefined && value === auto ? '' : String(value);
	});

	// Saves on Enter or when the box loses focus. A value outside the range goes back to the saved one.
	function commit() {
		const trimmed = text.trim();
		if (trimmed === '' && auto !== undefined) {
			if (value !== auto) onCommit(auto);
			return;
		}
		const parsed = Number(trimmed);
		const valid = trimmed !== '' && Number.isFinite(parsed) && (decimal || Number.isInteger(parsed)) && parsed >= min && parsed <= max;
		if (!valid) {
			text = auto !== undefined && value === auto ? '' : String(value);
			return;
		}
		if (parsed !== value) onCommit(parsed);
	}
</script>

<TextField
	variant="num"
	class={[wide && 'wide', says && 'says']}
	says={says?.[value]}
	{unit}
	inputmode={decimal ? 'decimal' : 'numeric'}
	placeholder={auto !== undefined ? (autoText ?? i18n.t('page.auto')) : undefined}
	aria-label={label}
	aria-labelledby={labelledby}
	aria-describedby={describedby}
	{disabled}
	bind:value={text}
	onchange={commit}
	onkeydown={(event) => event.key === 'Enter' && commit()}
/>
