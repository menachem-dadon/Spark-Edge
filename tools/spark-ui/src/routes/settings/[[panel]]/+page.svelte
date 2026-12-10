<script lang="ts">
	import { page } from '$app/state';
	import SettingsScreen from '$lib/features/settings/SettingsScreen.svelte';
	import { panelOf } from '$lib/features/settings/panels';
</script>

<SettingsScreen panel={panelOf(page.params.panel)} />
