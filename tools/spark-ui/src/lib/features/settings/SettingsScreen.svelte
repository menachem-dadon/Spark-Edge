<script lang="ts">
	import { untrack } from 'svelte';
	import type { IconName } from '$lib/design-system/icons';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import AppearancePanel from '$lib/features/chat/AppearancePanel.svelte';
	import ChatSettingsPanel from '$lib/features/chat/ChatSettingsPanel.svelte';
	import AboutPanel from './AboutPanel.svelte';
	import EnginePanel from './EnginePanel.svelte';
	import GeneralPanel from './GeneralPanel.svelte';
	import KeysPanel from './KeysPanel.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import StoragePanel from './StoragePanel.svelte';
	import { settingPanels, type SettingsPanel } from './panels';
	import VoicePanel from './VoicePanel.svelte';

	interface Props {
		panel: SettingsPanel;
	}

	let { panel }: Props = $props();
	const i18n = useI18n();
	let query = $state('');
	let content = $state<HTMLElement | null>(null);

	const icons: Record<SettingsPanel, IconName> = {
		general: 'settings',
		appearance: 'palette',
		chat: 'chat',
		voice: 'mic',
		storage: 'folder',
		engine: 'cpu',
		privacy: 'shield',
		keys: 'keyboard',
		about: 'info'
	};
	const shown = $derived(settingPanels.filter((item) => matches(item.id, item.label, item.keywords)));
	const current = $derived(settingPanels.find((item) => item.id === panel) ?? settingPanels[1]);

	// Another topic starts at its top (wave UI-8.2, note 22).
	$effect(() => {
		void panel;
		untrack(() => content?.scrollTo({ top: 0 }));
	});

	// A topic matches by its name or by the settings it holds.
	function matches(id: SettingsPanel, label: MessageKey, keywords: readonly MessageKey[]): boolean {
		const needle = query.trim().toLocaleLowerCase();
		if (!needle) return true;
		return [label, ...keywords].some((key) => i18n.t(key).toLocaleLowerCase().includes(needle)) || id.includes(needle);
	}
</script>

<div class="settings">
	<nav class="snav" aria-label={i18n.t('settings.topics')}>
		<h1 class="page-title">{i18n.t('screen.settings')}</h1>
		<TextField search placeholder={i18n.t('settings.search')} aria-label={i18n.t('settings.search')} bind:value={query} />
		{#each shown as item (item.id)}
			<a class="snav-item" href="#/settings/{item.id}" aria-current={item.id === current?.id ? 'page' : undefined}><Icon name={icons[item.id]} />{i18n.t(item.label)}</a>
		{/each}
		{#if shown.length === 0}<p class="muted none">{i18n.t('settings.noResults')}</p>{/if}
	</nav>
	<!-- tabindex: the keyboard can scroll a topic with no controls in it (Keyboard, Voice). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="spanel" role="region" aria-label={i18n.t('settings.content')} tabindex="0" bind:this={content}>
		{#if current?.id === 'general'}
			<GeneralPanel />
		{:else if current?.id === 'storage'}
			<StoragePanel />
		{:else if current?.id === 'chat'}
			<ChatSettingsPanel />
		{:else if current?.id === 'appearance'}
			<AppearancePanel />
		{:else if current?.id === 'privacy'}
			<PrivacyPanel />
		{:else if current?.id === 'voice'}
			<VoicePanel />
		{:else if current?.id === 'engine'}
			<EnginePanel />
		{:else if current?.id === 'keys'}
			<KeysPanel />
		{:else if current?.id === 'about'}
			<AboutPanel />
		{/if}
	</div>
</div>

<style>
	.settings { display: grid; grid-template-columns: 248px minmax(0, 1fr); height: 100%; }
	.snav { padding: 28px 12px; border-inline-end: 1px solid var(--border); overflow: auto; scrollbar-gutter: stable; }
	.snav .page-title { margin: 0 10px 18px; }
	/* Inline, as in the prototype: the field then sits on its own line, and the margin works only at its sides. */
	.snav :global(.search) { display: inline; margin: 0 4px 12px; }
	.snav-item { position: relative; display: flex; align-items: center; gap: 10px; width: 100%; height: 38px; padding-inline: 12px; border-radius: 8px; font-size: 13.5px; color: var(--text); text-align: start; text-decoration: none; transition: background var(--m-fast); }
	.snav-item:hover { background: var(--fill-hover); }
	.snav-item :global(svg.i) { color: var(--text-2); }
	.snav-item[aria-current="page"] { background: var(--fill); font-weight: 600; }
	.snav-item[aria-current="page"] :global(svg.i) { color: var(--accent); }
	.snav-item[aria-current="page"]::before { content: ""; position: absolute; inset-inline-start: 0; top: 50%; width: 3px; height: 16px; translate: 0 -50%; border-radius: 3px; background: var(--accent); }
	.none { font-size: 13px; margin: 8px 12px; }
	/* The topic keeps the room of its scroll bar, so its heading stays in place in every topic (wave UI-8.2). The heading
	   stays at the top while the settings scroll under it. */
	.spanel { overflow: auto; scrollbar-gutter: stable; }
	.spanel:focus-visible { outline-offset: -2px; border-radius: 0; }
	.spanel :global(.spanel-inner) { max-width: 1000px; padding: 0 32px 56px; }
	.spanel :global(.spanel-head) { position: sticky; top: 0; z-index: 2; margin-inline: -32px; padding-block: 28px 4px; padding-inline: 32px; background: var(--layer); }
	.spanel :global(.spanel-head > h2) { font: 600 var(--fs-heading)/1.3 var(--font-display); margin: 0 0 4px; }
	/* A narrow window (200% zoom): the topics become a row above the panel. */
	@media (max-width: 999px) {
		.settings { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
		.snav { display: flex; align-items: center; gap: 4px; padding: 12px 16px; border-inline-end: 0; border-block-end: 1px solid var(--border); overflow-x: auto; overflow-y: hidden; scrollbar-gutter: auto; }
		.snav .page-title { flex: none; margin-block: 0; margin-inline: 4px 12px; }
		.snav-item { width: auto; height: 32px; padding-inline: 10px; flex: none; white-space: nowrap; }
		.snav :global(.search) { display: block; flex: none; width: 200px; margin: 0 4px; }
		.spanel :global(.spanel-inner) { padding: 0 20px 40px; }
		.spanel :global(.spanel-head) { margin-inline: -20px; padding-block-start: 20px; padding-inline: 20px; }
	}
</style>
