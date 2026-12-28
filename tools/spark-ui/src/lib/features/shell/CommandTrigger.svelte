<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	interface Props {
		expanded: boolean;
		// The pointer or the focus came to the button, so the window may open next.
		onsoon: () => void;
		onclick: () => void;
	}

	let { expanded, onsoon, onclick }: Props = $props();
	const i18n = useI18n();
</script>

<button type="button" class="cmd-trigger" aria-label={i18n.t('palette.openLabel')} aria-haspopup="dialog" aria-expanded={expanded} onpointerenter={onsoon} onfocus={onsoon} {onclick}>
	<Icon name="search" />
	<span>{i18n.t('palette.open')}</span>
	<span class="kbds" aria-hidden="true"><kbd>Ctrl</kbd><kbd>K</kbd></span>
</button>

<style>
	.cmd-trigger { width: 420px; height: var(--h-s); display: flex; align-items: center; gap: 8px; padding-inline: 10px 6px; border-radius: var(--r-s); background: color-mix(in srgb, var(--surface) 72%, transparent); border: 1px solid transparent; color: var(--text-2); font-size: 13px; -webkit-app-region: no-drag; transition: background var(--m-fast) var(--ease); }
	.cmd-trigger:hover { background: var(--surface); }
	:global([data-theme="dark"]) .cmd-trigger { background: var(--fill); }
	:global([data-theme="dark"]) .cmd-trigger:hover { background: var(--btn-hover); }
	.kbds { margin-inline-start: auto; display: flex; gap: 3px; }
	@media (max-width: 999px) { .cmd-trigger { width: min(420px, 38vw); } }
</style>
