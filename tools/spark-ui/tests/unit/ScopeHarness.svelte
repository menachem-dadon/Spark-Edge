<script lang="ts">
	import type { Component } from 'svelte';
	import { setUiScope, type UiScope } from '$lib/state/ui-scope';

	// Renders one component under a chosen theme, language and level.
	let { scope, component: Inner, props = {} }: { scope: UiScope; component: Component<any>; props?: Record<string, unknown> } = $props();
	// svelte-ignore state_referenced_locally
	setUiScope(scope);
</script>

<div dir={scope.dir} lang={scope.locale}><Inner {...props} /></div>
