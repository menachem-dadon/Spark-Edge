<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// Settings > Appearance. The layout of the chat works from wave UI-4 (2.5); the rest of the panel comes in UI-7.
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();

	async function tabs(value: boolean) {
		try {
			await chat.saveDefaults({ tabs: value });
		} catch (reason) {
			toast.show(errorText(describeError(reason, i18n.locale)), { tone: 'error' });
		}
	}
</script>

<div class="spanel-inner" data-panel="appearance">
	<h2>{i18n.t('settings.appearance')}</h2>
	<div class="page-sub">{i18n.t('ap.sub')}</div>
	<div class="callout info"><Icon name="clock" /><div class="grow">{i18n.t('ap.soon')}</div></div>

	<SettingGroup title={i18n.t('ap.layout')}>
		<SettingRow icon="sidebar" title={i18n.t('ap.sidebar')} description={i18n.t('ap.sidebarDesc')}>
			{#snippet control()}<span class="soon-tag">{i18n.t('chat.soon')}</span>{/snippet}
		</SettingRow>
		<SettingRow icon="columns" min="advanced" title={i18n.t('ap.tabs')} description={i18n.t('ap.tabsDesc')}>
			{#snippet control(ids)}
				<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={chat.defaults.tabs} onchange={(event) => void tabs(event.currentTarget.checked)} />
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.callout { margin-top: 18px; }
	.soon-tag { font-size: 12px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 2px 10px; }
</style>
