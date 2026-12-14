<script lang="ts">
	import type { IconName } from '$lib/design-system/icons';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import AppearancePanel from '$lib/features/chat/AppearancePanel.svelte';
	import ChatSettingsPanel from '$lib/features/chat/ChatSettingsPanel.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import StoragePanel from './StoragePanel.svelte';
	import { settingPanels, type SettingsPanel } from './panels';

	interface Props {
		panel: SettingsPanel;
	}

	let { panel }: Props = $props();
	const i18n = useI18n();
	let query = $state('');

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
	<div class="spanel" role="region" aria-label={i18n.t('settings.content')}>
		{#if current?.id === 'storage'}
			<StoragePanel />
		{:else if current?.id === 'chat'}
			<ChatSettingsPanel />
		{:else if current?.id === 'appearance'}
			<AppearancePanel />
		{:else if current?.id === 'privacy'}
			<PrivacyPanel />
		{:else if current}
			<div class="spanel-inner" data-placeholder="UI-7">
				<h2>{i18n.t(current.label)}</h2>
				<div class="page-sub">{i18n.t('settings.soonSub', { name: i18n.t(current.label) })}</div>
				<div class="soon">
					<Hive rings={2} size={9} gap={2} width={92} height={84} lit={0.4} />
					<p>{i18n.t('placeholder.legacy')} <a href="/">{i18n.t('placeholder.openLegacy')}</a></p>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.settings { display: grid; grid-template-columns: 248px minmax(0, 1fr); height: 100%; }
	.snav { padding: 28px 12px; border-inline-end: 1px solid var(--border); overflow: auto; }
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
	.spanel { overflow: auto; }
	.spanel :global(.spanel-inner) { max-width: 1000px; padding: 28px 32px 56px; }
	.spanel :global(.spanel-inner > h2) { font: 600 var(--fs-heading)/1.3 var(--font-display); margin: 0 0 4px; }
	.soon { margin-top: 40px; display: grid; justify-items: center; gap: 10px; text-align: center; }
	.soon p { color: var(--text-2); max-width: 460px; margin: 0; line-height: 1.75; }
	.soon a { color: var(--accent); font-weight: 600; }
</style>
