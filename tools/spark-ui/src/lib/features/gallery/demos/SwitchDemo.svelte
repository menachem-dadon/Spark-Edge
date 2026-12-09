<script lang="ts">
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	const uid = $props.id();
	let mica = $state(true);
	let motion = $state(false);
</script>

<div class="demo">
	<div class="line"><span id="{uid}-a">{i18n.t('gallery.switchMica')}</span><Switch bind:checked={mica} aria-labelledby="{uid}-a" /></div>
	<div class="line"><span id="{uid}-b">{i18n.t('gallery.switchMotion')}</span><Switch bind:checked={motion} aria-labelledby="{uid}-b" /></div>
	<div class="line muted"><span id="{uid}-c">{i18n.t('gallery.switchBattery')}</span><Switch checked disabled aria-labelledby="{uid}-c" /></div>
</div>

<style>
	.demo { display: grid; gap: 12px; max-width: 320px; }
	.line { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
</style>
