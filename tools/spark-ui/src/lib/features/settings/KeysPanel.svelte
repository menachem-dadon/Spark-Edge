<script lang="ts">
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';

	// Settings > Keyboard shortcuts: every shortcut of the app. The send keys follow Settings > Chat.
	const i18n = useI18n();
	const chat = useChat();
	const RANGE = '–';

	interface Shortcut {
		label: MessageKey;
		keys: string[];
		// A shortcut of a later wave shows its keys with the wave.
		wave?: string;
	}

	const general: Shortcut[] = [
		{ label: 'keys.palette', keys: ['Ctrl', 'K'] },
		{ label: 'keys.newChat', keys: ['Ctrl', 'N'] },
		{ label: 'keys.settings', keys: ['Ctrl', ','] },
		{ label: 'keys.areas', keys: ['Alt', '1', RANGE, '7'] },
		{ label: 'keys.quickAsk', keys: ['Ctrl', 'Shift', 'Space'], wave: 'UI-10' }
	];
	const ctrlEnter = $derived(chat.settings.sendKey === 'ctrl-enter');
	const inChat = $derived<Shortcut[]>([
		{ label: 'keys.composer', keys: ['Ctrl', 'L'] },
		{ label: 'keys.send', keys: ctrlEnter ? ['Ctrl', 'Enter'] : ['Enter'] },
		{ label: 'keys.newLine', keys: ctrlEnter ? ['Enter'] : ['Shift', 'Enter'] },
		{ label: 'keys.stop', keys: ['Esc'] },
		{ label: 'keys.regenerate', keys: ['Ctrl', 'Shift', 'R'] },
		{ label: 'keys.copyLast', keys: ['Ctrl', 'Shift', 'C'] },
		{ label: 'keys.inspector', keys: ['Ctrl', ']'] },
		{ label: 'keys.prompts', keys: ['/'] },
		{ label: 'keys.menu', keys: ['Shift', 'F10'] }
	]);
</script>

{#snippet rows(list: Shortcut[])}
	{#each list as row (row.label)}
		<div class="krow">
			<span>{i18n.t(row.label)}{#if row.wave}<span class="soon">{i18n.t('keys.soon', { wave: row.wave })}</span>{/if}</span>
			<span class="keys">{#each row.keys as key, index (index)}{#if key === RANGE}{key}{:else}<kbd>{key}</kbd>{/if}{/each}</span>
		</div>
	{/each}
{/snippet}

<div class="spanel-inner" data-panel="keys">
	<header class="spanel-head">
		<h2>{i18n.t('settings.keys')}</h2>
		<div class="page-sub">{i18n.t('keys.sub')}</div>
	</header>
	<SettingGroup title={i18n.t('keys.general')}>{@render rows(general)}</SettingGroup>
	<SettingGroup title={i18n.t('keys.chat')}>{@render rows(inChat)}</SettingGroup>
</div>

<style>
	.soon { margin-inline-start: 8px; font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 1px 8px; }
</style>
