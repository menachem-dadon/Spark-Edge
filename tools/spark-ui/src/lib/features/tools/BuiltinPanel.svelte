<script lang="ts">
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { globalSources } from './catalog';
	import ToolSwitch from './ToolSwitch.svelte';
	import { parseCustomTools, toolDefaults, toolLimits, type ToolPatch, type ToolSettings } from './settings';
	import { useTools } from './tools.svelte';

	// The tools that come with Spark Edge (5.8, 5.9, 5.15, 15.2, 15.3), and the folder the model works in.
	const tools = useTools();
	const i18n = useI18n();
	const explain = useExplain();
	const toast = useToast();
	const builtin = $derived(tools.settings.builtin);
	const folder = $derived(tools.settings.folder);
	const customSources = $derived(globalSources(tools.settings, []).filter((item) => item.kind === 'custom'));
	let custom = $state('');
	let customBad = $state(false);

	$effect.pre(() => {
		custom = tools.settings.custom;
	});

	// The state of the folder (it may be gone) and of the file tools comes from the manager, and changes with these settings.
	$effect(() => {
		void folder.path;
		void folder.read;
		void folder.write;
		void folder.shell;
		tools.refresh().catch(() => undefined);
	});

	const found = $derived(tools.list?.folder ?? null);
	const permissions = $derived([
		{ value: 'ask' as const, label: i18n.t('tools.ask') },
		{ value: 'always' as const, label: i18n.t('tools.always') },
		{ value: 'block' as const, label: i18n.t('tools.block') }
	]);

	const failure = (reason: unknown) => i18n.t('tools.saveFailed', { error: reason instanceof Error ? reason.message : String(reason) });
	const failed = (reason: unknown) => toast.show(failure(reason), { tone: 'error' });

	async function change(work: Promise<void>): Promise<void> {
		try { await work; } catch (reason) { failed(reason); throw reason; }
	}

	type Values = ToolSettings['builtin'] & ToolSettings['folder'] & Pick<ToolSettings, 'custom'>;
	const marks = useRowMarks<Values>(
		() => ({ ...builtin, ...folder, custom: tools.settings.custom }),
		() => ({ ...toolDefaults.builtin, ...toolDefaults.folder, custom: toolDefaults.custom }),
		({ custom: text, ...patch }) => save(text !== undefined ? { custom: text } : Object.keys(patch).some((key) => key in toolDefaults.builtin) ? { builtin: patch } : { folder: patch })
	);
	const put = async (patch: ToolPatch) => {
		const values: Partial<Values> = { ...patch.builtin, ...patch.folder, ...(patch.custom === undefined ? {} : { custom: patch.custom }) };
		try {
			await tools.save(patch);
			marks.saved(values);
		} catch (reason) {
			marks.failed(values, failure(reason));
			throw reason;
		}
	};
	const save = (patch: ToolPatch) => void put(patch).catch(() => undefined);

	async function choose() {
		try {
			const chosen = await api.browseFolder();
			if (chosen.cancelled || !chosen.path) return;
			await tools.save({ folder: { path: chosen.path } });
		} catch (reason) {
			failed(reason);
		}
	}

	function saveCustom() {
		customBad = parseCustomTools(custom) === null;
		if (!customBad) save({ custom: custom.trim() });
	}
</script>

{#snippet own(key: 'computer' | 'conversations' | 'math', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={builtin[key]} onToggle={(value) => put({ builtin: { [key]: value } })} />
{/snippet}

{#snippet inFolder(key: 'read' | 'write' | 'shell' | 'full_path', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={folder[key]} onToggle={(value) => put({ folder: { [key]: value } })} />
{/snippet}

<div class="sgroup">
	<SettingRow icon="gauge" title={i18n.t('builtin.computer')} {...explain('builtin.computerDesc')} {...marks.row('computer')}>
		{#snippet control(ids)}{@render own('computer', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" title={i18n.t('builtin.javascript')} {...explain('builtin.javascriptDesc')} {...marks.row('javascript')}>
		{#snippet control()}
			<Segmented size="sm" options={permissions} value={builtin.javascript} label={i18n.t('builtin.javascriptLabel')} onchange={(value) => save({ builtin: { javascript: value } })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="search" title={i18n.t('builtin.conversations')} {...explain('builtin.conversationsDesc')} {...marks.row('conversations')}>
		{#snippet control(ids)}{@render own('conversations', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="grid" title={i18n.t('builtin.math')} {...explain('builtin.mathDesc')} {...marks.row('math')}>
		{#snippet control(ids)}{@render own('math', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" layout="stack" min="developer" title={i18n.t('builtin.custom')} {...explain('builtin.customDesc')} {...marks.row('custom')}>
		{#snippet extra()}{#if customBad}<span class="bad" role="alert">{i18n.t('builtin.customBad')}</span>{/if}{/snippet}
		{#snippet control(ids)}
			<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} aria-invalid={customBad} spellcheck={false} placeholder={'[{ "type": "function", "function": { "name": "get_weather", "parameters": { "type": "object", "properties": { "city": { "type": "string" } } } } }]'} bind:value={custom} onchange={saveCustom} />
		{/snippet}
	</SettingRow>
	{#each customSources as item (item.source)}
		<SettingRow icon="code" title={item.name}>
			{#snippet control(ids)}
				<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} checked={item.on} onToggle={(value) => change(tools.setSource(item.source, value))} />
			{/snippet}
		</SettingRow>
	{/each}
</div>

<SettingGroup title={i18n.t('builtin.folder')}>
	<SettingRow icon="folder" title={i18n.t('builtin.folderTitle')} {...explain('builtin.folderDesc')}>
		{#snippet control()}
			{#if folder.path}
				<bdi class="mono-in path" {...tip(folder.path)}>{folder.path}</bdi>
				<Button size="sm" onclick={() => void choose()}>{i18n.t('builtin.folderChange')}</Button>
				<IconButton size="sm" icon="x" label={i18n.t('builtin.folderClear')} onclick={() => save({ folder: { path: '' } })} />
			{:else if found?.default}
				<span class="muted">{i18n.t('builtin.folderDefault')}</span>
				<bdi class="mono-in path" {...tip(found.path)} data-default-folder>{found.path}</bdi>
				<Button size="sm" onclick={() => void choose()}>{i18n.t('builtin.folderChoose')}</Button>
			{:else}
				<span class="muted">{i18n.t('builtin.folderNone')}</span>
				<Button size="sm" onclick={() => void choose()}>{i18n.t('builtin.folderChoose')}</Button>
			{/if}
		{/snippet}
	</SettingRow>
	{#if folder.path && found?.path === folder.path && !found.exists}
		<div class="inner"><div class="callout err" role="status"><Icon name="alert" /><div>{i18n.t('builtin.folderMissing')}</div></div></div>
	{:else if folder.path && found?.error}
		<div class="inner"><div class="callout err" role="status"><Icon name="alert" /><div>{i18n.t('builtin.folderFailed', { error: found.error })}</div></div></div>
	{:else if !folder.path && found?.default}
		<div class="inner"><div class="callout info"><Icon name="info" /><div>{i18n.t('builtin.folderDefaultHint')}</div></div></div>
	{:else if !folder.path}
		<div class="inner"><div class="callout info"><Icon name="info" /><div>{i18n.t('builtin.folderNeeded')}</div></div></div>
	{/if}
	<SettingRow icon="search" title={i18n.t('builtin.read')} {...explain('builtin.readDesc')} {...marks.row('read')}>
		{#snippet control(ids)}{@render inFolder('read', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="edit" title={i18n.t('builtin.write')} {...explain('builtin.writeDesc')} {...marks.row('write')}>
		{#snippet titleExtra()}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.changesFiles')}</span>{/snippet}
		{#snippet control(ids)}{@render inFolder('write', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" title={i18n.t('builtin.shell')} {...explain('builtin.shellDesc')} {...marks.row('shell')}>
		{#snippet titleExtra()}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.actsHere')}</span>{/snippet}
		{#snippet extra()}{#if folder.shell}{i18n.t('builtin.shellNote')}{/if}{/snippet}
		{#snippet control(ids)}{@render inFolder('shell', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="search" min="developer" title={i18n.t('builtin.depth')} {...explain('builtin.depthDesc')} {...marks.row('depth')}>
		{#snippet control(ids)}
			<NumberInput value={folder.depth} min={toolLimits.depth[0]} max={toolLimits.depth[1]} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => save({ folder: { depth: value } })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="file" min="developer" title={i18n.t('builtin.fullPath')} {...explain('builtin.fullPathDesc')} {...marks.row('full_path')}>
		{#snippet control(ids)}{@render inFolder('full_path', ids)}{/snippet}
	</SettingRow>
</SettingGroup>

<style>
	.sgroup { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); overflow: hidden; margin-top: 16px; }
	.path { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.inner { padding: 12px 18px; border-top: 1px solid var(--line-soft); }
	.bad { color: var(--danger); }
</style>
