<script lang="ts">
	import { page } from '$app/state';
	import ActivityScreen from '$lib/features/activity/ActivityScreen.svelte';
</script>

<ActivityScreen tab={page.params.tab === 'requests' || page.params.tab === 'logs' ? page.params.tab : 'engine'} />
