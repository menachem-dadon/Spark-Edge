<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import OptionRow from '$lib/design-system/components/OptionRow.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import type { MessageKey } from '$lib/i18n';
	import type { Level } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let chosen = $state('');
	let level = $state<Level>('advanced');
	let pickerOpen = $state(false);

	const actions: { key: MessageKey; icon: IconName }[] = [
		{ key: 'gallery.menuRename', icon: 'edit' },
		{ key: 'gallery.menuPin', icon: 'pin' },
		{ key: 'gallery.menuDuplicate', icon: 'branch' },
		{ key: 'gallery.menuExport', icon: 'download' }
	];
	const levelRows: { value: Level; name: MessageKey; detail: MessageKey }[] = [
		{ value: 'basic', name: 'level.basic', detail: 'gallery.levelBasicDesc' },
		{ value: 'advanced', name: 'level.advanced', detail: 'gallery.levelAdvancedDesc' },
		{ value: 'developer', name: 'level.developer', detail: 'gallery.levelDeveloperDesc' }
	];
	const choose = (key: MessageKey) => (chosen = i18n.t(key));
</script>

{#snippet items()}
	{#each actions as action (action.key)}<MenuItem icon={action.icon} onSelect={() => choose(action.key)}>{i18n.t(action.key)}</MenuItem>{/each}
	<MenuSeparator />
	<MenuItem icon="trash" danger onSelect={() => choose('gallery.menuDelete')}>{i18n.t('gallery.menuDelete')}</MenuItem>
{/snippet}

<div class="demo">
	<div class="line">
		<Menu label={i18n.t('gallery.iconMore')}>
			{#snippet trigger({ props })}<IconButton {...props} icon="dots" label={i18n.t('gallery.iconMore')} />{/snippet}
			{@render items()}
		</Menu>
		<Popover label={i18n.t('gallery.levelPicker')} bind:open={pickerOpen}>
			{#snippet trigger({ props })}<Button {...props} icon="gauge" iconEnd="down">{i18n.t(levelRows.find((row) => row.value === level)?.name ?? 'level.basic')}</Button>{/snippet}
			{#each levelRows as row (row.value)}
				<OptionRow
					selected={row.value === level}
					title={i18n.t(row.name)}
					onclick={() => {
						level = row.value;
						pickerOpen = false;
					}}
				>
					{#snippet lead()}<Icon name="gauge" />{/snippet}
					{#snippet detail()}<span class="detail">{i18n.t(row.detail)}</span>{/snippet}
				</OptionRow>
			{/each}
			{#snippet footer()}<LinkButton iconEnd="next">{i18n.t('gallery.levelMore')}</LinkButton>{/snippet}
		</Popover>
	</div>
	<ContextMenu label={i18n.t('gallery.iconMore')}>
		{#snippet target({ props })}<div {...props} class="target" tabindex="0" role="button" aria-haspopup="menu">{i18n.t('gallery.contextTarget')}</div>{/snippet}
		{@render items()}
	</ContextMenu>
	<p class="muted" aria-live="polite">{chosen ? i18n.t('gallery.menuChose', { item: chosen }) : ''}</p>
</div>

<style>
	.demo { display: grid; gap: 14px; }
	.line { display: flex; gap: 8px; align-items: center; }
	.target { padding: 18px; border: 1px dashed var(--control-border); border-radius: var(--r-s); background: var(--surface); color: var(--text-2); font-size: 13px; line-height: 1.6; }
	.detail { font-size: 12px; color: var(--text-2); }
	p { margin: 0; min-height: 1.5em; font-size: 13px; }
</style>
