<script lang="ts">
	import 'virtual:spark-tokens.css';
	import '$lib/design-system/styles/base.css';
	import type { Snippet } from 'svelte';
	import SparkDefs from '$lib/design-system/components/SparkDefs.svelte';
	import Titlebar from '$lib/design-system/components/Titlebar.svelte';
	import ToastHost from '$lib/design-system/components/ToastHost.svelte';
	import { provideToaster } from '$lib/design-system/toast.svelte';
	import { localeInfo, translate } from '$lib/i18n';
	import { desktop } from '$lib/platform/desktop';
	import { Preferences, providePreferences } from '$lib/state/preferences.svelte';
	import { setUiScope } from '$lib/state/ui-scope';

	let { children }: { children: Snippet } = $props();

	function storage(): Storage | undefined {
		try {
			return window.localStorage;
		} catch {
			return undefined;
		}
	}

	const prefs = providePreferences(new Preferences(storage()));
	setUiScope({
		get locale() {
			return prefs.locale;
		},
		get dir() {
			return localeInfo[prefs.locale].dir;
		},
		get theme() {
			return prefs.resolvedTheme;
		},
		get level() {
			return prefs.level;
		},
		portal: undefined
	});
	const toaster = provideToaster();

	$effect(() => {
		const root = document.documentElement;
		root.lang = localeInfo[prefs.locale].tag;
		root.dir = localeInfo[prefs.locale].dir;
		root.dataset.theme = prefs.resolvedTheme;
		// The window paints its own frame and Mica layer in the same theme.
		desktop.send(prefs.resolvedTheme === 'dark' ? 'window:theme:dark' : 'window:theme:light');
	});

	$effect(() => {
		const stop = prefs.watchSystemTheme(matchMedia('(prefers-color-scheme: dark)'));
		void prefs.connect();
		desktop.send('window:backdrop:mica');
		return stop;
	});
</script>

<svelte:head><title>Spark Edge</title></svelte:head>

<SparkDefs />
<div class="shell">
	<Titlebar crumb={translate(prefs.locale, 'gallery.title')} />
	<main class="content">{@render children()}</main>
</div>
<ToastHost {toaster} />

<style>
	.shell { display: grid; grid-template-rows: var(--title-h) minmax(0, 1fr); height: 100vh; background: var(--chrome); }
	.shell :global(.titlebar) { background: var(--chrome); }
	.content { overflow: auto; background: var(--layer); border-block-start: 1px solid var(--border); }
</style>
