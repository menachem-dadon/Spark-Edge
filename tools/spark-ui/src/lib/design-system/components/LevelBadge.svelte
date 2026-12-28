<script lang="ts">
	import type { Level } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	interface Props {
		level: Exclude<Level, 'basic'>;
	}

	let { level }: Props = $props();
	const i18n = useI18n();
</script>

<span class="badge-lvl">{i18n.t(level === 'advanced' ? 'level.advanced' : 'level.developer')}</span>

<style>
	.badge-lvl { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; --corner: round; background: var(--surface-2); color: var(--text-2); }
</style>
