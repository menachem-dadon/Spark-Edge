<script lang="ts">
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Settings > Keyboard shortcuts: every shortcut of the app. The send keys follow Settings > Chat.
	const i18n = useI18n();
	const chat = useChat();
	const live = useLive();
	const RANGE = '–';

	interface Shortcut {
		label: MessageKey;
		// Empty for a shortcut that is turned off.
		keys: string[];
	}

	const quickKeys = $derived(live.application?.quick_ask_keys ?? '');
	const general = $derived<Shortcut[]>([
		{ label: 'keys.palette', keys: ['Ctrl', 'K'] },
		{ label: 'keys.newChat', keys: ['Ctrl', 'N'] },
		{ label: 'keys.settings', keys: ['Ctrl', ','] },
		{ label: 'keys.areas', keys: ['Alt', '1', RANGE, '7'] },
		{ label: 'keys.quickAsk', keys: quickKeys.split('+').filter(Boolean) }
	]);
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
		{ label: 'keys.menu', keys: ['Shift', 'F10'] },
		{ label: 'keys.move', keys: ['Alt', i18n.t('keys.arrows')] }
	]);
</script>

{#snippet rows(list: Shortcut[])}
	{#each list as row (row.label)}
		<div class="krow">
			<span>{i18n.t(row.label)}</span>
			<span class="keys">{#each row.keys as key, index (index)}{#if key === RANGE}{key}{:else}<kbd>{key}</kbd>{/if}{:else}<span class="off">{i18n.t('keys.off')}</span>{/each}</span>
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
	.off { font-size: 12.5px; color: var(--text-2); }
</style>
