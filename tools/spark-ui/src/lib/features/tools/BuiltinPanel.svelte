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
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { globalSources } from './catalog';
	import ToolSwitch from './ToolSwitch.svelte';
	import { parseCustomTools, toolLimits, type ToolPatch } from './settings';
	import { useTools } from './tools.svelte';

	// The tools that come with Spark Edge (5.8, 5.9, 5.15, 15.2, 15.3), and the folder the model works in.
	const tools = useTools();
	const i18n = useI18n();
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
		void folder.enabled;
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

	function failed(reason: unknown) {
		toast.show(i18n.t('tools.saveFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
	}

	async function change(work: Promise<void>): Promise<void> {
		try { await work; } catch (reason) { failed(reason); throw reason; }
	}

	const save = (patch: ToolPatch) => void tools.save(patch).catch(failed);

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

{#snippet own(key: 'computer' | 'conversations' | 'time' | 'math' | 'attachments', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={builtin[key]} onToggle={(value) => change(tools.save({ builtin: { [key]: value } }))} />
{/snippet}

{#snippet inFolder(key: 'enabled' | 'read' | 'write' | 'shell' | 'full_path', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={folder[key]} onToggle={(value) => change(tools.save({ folder: { [key]: value } }))} />
{/snippet}

<div class="page-sub">{i18n.t('builtin.sub')}</div>
<div class="sgroup">
	<SettingRow icon="gauge" title={i18n.t('builtin.computer')} description={i18n.t('builtin.computerDesc')}>
		{#snippet control(ids)}{@render own('computer', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" title={i18n.t('builtin.javascript')} description={i18n.t('builtin.javascriptDesc')}>
		{#snippet control()}
			<Segmented size="sm" options={permissions} value={builtin.javascript} label={i18n.t('builtin.javascriptLabel')} onchange={(value) => save({ builtin: { javascript: value } })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="search" title={i18n.t('builtin.conversations')} description={i18n.t('builtin.conversationsDesc')}>
		{#snippet control(ids)}{@render own('conversations', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="clock" title={i18n.t('builtin.time')} description={i18n.t('builtin.timeDesc')}>
		{#snippet control(ids)}{@render own('time', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="grid" title={i18n.t('builtin.math')} description={i18n.t('builtin.mathDesc')}>
		{#snippet control(ids)}{@render own('math', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="file" title={i18n.t('tool.read_attachment')} description={i18n.t('builtin.attachmentsDesc')}>
		{#snippet control(ids)}{@render own('attachments', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" layout="stack" min="developer" title={i18n.t('builtin.custom')} description={i18n.t('builtin.customDesc')}>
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
	<SettingRow icon="folder" title={i18n.t('chat.toolsFolder')} description={i18n.t('builtin.folderEnabledDesc')}>
		{#snippet control(ids)}{@render inFolder('enabled', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="folder" title={i18n.t('builtin.folderTitle')} description={i18n.t('builtin.folderDesc')}>
		{#snippet control()}
			{#if folder.path}
				<bdi class="mono-in path" title={folder.path}>{folder.path}</bdi>
				<Button size="sm" onclick={() => void choose()}>{i18n.t('builtin.folderChange')}</Button>
				<IconButton size="sm" icon="x" label={i18n.t('builtin.folderClear')} title={i18n.t('builtin.folderClear')} onclick={() => save({ folder: { path: '' } })} />
			{:else if found?.default}
				<span class="muted">{i18n.t('builtin.folderDefault')}</span>
				<bdi class="mono-in path" title={found.path} data-default-folder>{found.path}</bdi>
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
	<SettingRow icon="search" title={i18n.t('builtin.read')} description={i18n.t('builtin.readDesc')}>
		{#snippet control(ids)}{@render inFolder('read', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="edit" title={i18n.t('builtin.write')} description={i18n.t('builtin.writeDesc')}>
		{#snippet titleExtra()}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.changesFiles')}</span>{/snippet}
		{#snippet control(ids)}{@render inFolder('write', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="code" title={i18n.t('builtin.shell')} description={i18n.t('builtin.shellDesc')}>
		{#snippet titleExtra()}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.actsHere')}</span>{/snippet}
		{#snippet extra()}{#if folder.shell}{i18n.t('builtin.shellNote')}{/if}{/snippet}
		{#snippet control(ids)}{@render inFolder('shell', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="search" min="developer" title={i18n.t('builtin.depth')} description={i18n.t('builtin.depthDesc')}>
		{#snippet control(ids)}
			<NumberInput value={folder.depth} min={toolLimits.depth[0]} max={toolLimits.depth[1]} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => save({ folder: { depth: value } })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="file" min="developer" title={i18n.t('builtin.fullPath')} description={i18n.t('builtin.fullPathDesc')}>
		{#snippet control(ids)}{@render inFolder('full_path', ids)}{/snippet}
	</SettingRow>
</SettingGroup>

<style>
	.page-sub { margin: 16px 2px 0; }
	.sgroup { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); overflow: hidden; margin-top: 12px; }
	.path { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.inner { padding: 12px 18px; border-top: 1px solid var(--border); }
	.bad { color: var(--danger); }
</style>
