<script lang="ts">
	import type { ClassValue } from 'svelte/elements';
	import { icons, type IconName } from '../icons';

	interface Props {
		name: IconName;
		// Mirror the icon in right-to-left text, for arrows that point in the reading direction.
		flip?: boolean;
		class?: ClassValue;
	}

	let { name, flip = false, class: className }: Props = $props();
</script>

<!-- The markup comes from the fixed icon table in icons.ts, never from user input. -->
<svg class={['i', flip && 'flip-rtl', className]} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{@html icons[name]}</svg>
