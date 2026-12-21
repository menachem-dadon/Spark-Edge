<script lang="ts">
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { toolLimits, type ToolSettings } from './settings';
	import ToolSwitch from './ToolSwitch.svelte';
	import { useTools } from './tools.svelte';

	// How the model may use tools (5.10 to 5.14): the general approval rule, the limits, and what the chat shows.
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const behavior = $derived(tools.settings.behavior);
	let param = $state('');

	$effect.pre(() => {
		param = behavior.row_param;
	});

	function save(patch: Partial<ToolSettings['behavior']>) {
		tools.save({ behavior: patch }).catch((reason: unknown) => toast.show(i18n.t('tools.saveFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' }));
	}
</script>

{#snippet toggle(key: 'approve_changes' | 'show_content' | 'round_stats', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={behavior[key]} onchange={(event) => save({ [key]: event.currentTarget.checked })} />
{/snippet}

<div class="sgroup">
	<SettingRow icon="plug" title={i18n.t('behavior.mcp')} description={i18n.t('behavior.mcpDesc')}>
		{#snippet control(ids)}
			<ToolSwitch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={behavior.mcp} onToggle={async (value) => {
				try { await tools.setSource('mcp', value); } catch (reason) {
					toast.show(i18n.t('tools.saveFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
					throw reason;
				}
			}} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="shield" title={i18n.t('behavior.approve')} description={i18n.t('behavior.approveDesc')}>
		{#snippet control(ids)}{@render toggle('approve_changes', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="refresh" title={i18n.t('behavior.rounds')} description={i18n.t('behavior.roundsDesc')}>
		{#snippet control(ids)}
			<NumberInput value={behavior.max_rounds} min={toolLimits.max_rounds[0]} max={toolLimits.max_rounds[1]} auto={0} autoText={i18n.t('behavior.unlimited')} label={i18n.t('behavior.roundsLabel')} describedby={ids.descId} onCommit={(value) => save({ max_rounds: value })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="clock" title={i18n.t('behavior.timeout')} description={i18n.t('behavior.timeoutDesc')}>
		{#snippet control(ids)}
			<NumberInput value={behavior.timeout} min={toolLimits.timeout[0]} max={toolLimits.timeout[1]} auto={0} autoText={i18n.t('behavior.unlimited')} label={i18n.t('behavior.timeoutLabel')} describedby={ids.descId} onCommit={(value) => save({ timeout: value })} /><span class="muted">{i18n.t('behavior.seconds')}</span>
		{/snippet}
	</SettingRow>
	<SettingRow icon="tool" title={i18n.t('behavior.showContent')} description={i18n.t('behavior.showContentDesc')}>
		{#snippet control(ids)}{@render toggle('show_content', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="activity" min="advanced" title={i18n.t('behavior.roundStats')} description={i18n.t('behavior.roundStatsDesc')}>
		{#snippet control(ids)}{@render toggle('round_stats', ids)}{/snippet}
	</SettingRow>
	<SettingRow icon="tool" min="developer" title={i18n.t('behavior.rowParam')} description={i18n.t('behavior.rowParamDesc')}>
		{#snippet control(ids)}
			<TextField variant="mono" class="row-param" id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} placeholder={i18n.t('mcp.rowParamNone')} maxlength={64} spellcheck={false} bind:value={param} onchange={() => save({ row_param: param.trim() })} />
		{/snippet}
	</SettingRow>
</div>

<style>
	.sgroup { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); overflow: hidden; margin-top: 16px; }
	.sgroup :global(.row-param) { width: 140px; }
</style>
