<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import type { ModelRecommendation } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import CodeBlock from '$lib/design-system/components/CodeBlock.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import Steps from '$lib/design-system/components/Steps.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { gib, isLoaded, libraryFit, runtimeStatus, speedOf } from '$lib/features/models/model-info';
	import { copyText, saveFile } from '$lib/files';
	import { formatBytes, formatNumber } from '$lib/format';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { agentModels, blockingNote, changesSettings, filesToSave, finishOf, listsModels, modelHint, noteKeys, problemText, recommendedModel, tileOf } from './agents';
	import type { Agent, ConnectionInput, ConnectionPreview, ConnectionTest, SavedConnection } from './types';

	// Connects one agent in steps: the model, the project folder, then a test with a real answer and the start.
	interface Props {
		open: boolean;
		agent: Agent | null;
		// The connection being edited. null makes a new one.
		connection: SavedConnection | null;
		onSaved: () => void;
	}

	let { open = $bindable(false), agent, connection, onSaved }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const uid = $props.id();

	let step = $state(0);
	let model = $state('');
	let favorites = $state(true);
	let accepted = $state(false);
	let folder = $state('');
	let launchArguments = $state('');
	let id = $state('');
	let plan = $state<ModelRecommendation | undefined>(undefined);
	let preview = $state<ConnectionPreview | null>(null);
	let file = $state(0);
	let problem = $state('');
	let busy = $state(false);
	let testing = $state<AbortController | null>(null);
	let result = $state<ConnectionTest | null>(null);

	const finish = $derived(agent ? finishOf(agent) : 'run');
	// A file alone does not open in a folder, so it has no folder step.
	const steps = $derived(agent?.project && finish !== 'export' ? (['model', 'folder', 'end'] as const) : (['model', 'end'] as const));
	const now = $derived(steps[step] ?? 'model');
	const stepNames = $derived(
		steps.map((item) => i18n.t(item === 'model' ? 'agent.stepModel' : item === 'folder' ? 'agent.stepFolder' : finish === 'run' ? 'agent.stepRun' : finish === 'save' ? 'agent.stepSave' : 'agent.stepExport'))
	);
	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const models = $derived(agentModels(live.library?.models ?? []));
	const recommended = $derived(recommendedModel(models, memory));
	const options = $derived(
		[...models]
			.sort((a, b) => Number(b === recommended) - Number(a === recommended) || Number(b.favorite) - Number(a.favorite))
			.map((item) => ({ value: item.id, label: item === recommended ? i18n.t('agent.modelRecommended', { model: item.display_name }) : item.display_name }))
	);
	const chosen = $derived(models.find((item) => item.id === model));
	const hint = $derived(chosen ? modelHint(chosen, memory, plan, speedOf(live.metrics?.models[model]), i18n.locale, i18n.t) : i18n.t('agent.noModels'));
	const fit = $derived(chosen ? libraryFit(chosen, memory, plan) : null);
	const experimental = $derived(agent?.id === 'claude-code');
	const blocked = $derived(preview ? blockingNote(preview.notes) : null);
	const ready = $derived(now === 'model' ? Boolean(chosen) && (!experimental || accepted) : now === 'folder' ? folder.trim() !== '' : !blocked);
	const shownFile = $derived(preview?.files[file] ?? preview?.files[0]);
	const loading = $derived(live.models.find((item) => item.id === model && item.status.value === 'loading'));
	const testText = $derived(loading ? i18n.t('agent.testLoading', { percent: Math.round(loadFraction(loading.status.progress) * 100) }) : i18n.t('agent.testing'));

	// The sheet starts from the saved connection, or empty. Later changes of the live state do not touch what was chosen.
	let was = false;
	$effect.pre(() => {
		if (open && !was) {
			step = file = 0;
			model = models.find((item) => item.id === connection?.model_id)?.id ?? recommended?.id ?? options[0]?.value ?? '';
			favorites = connection?.include_favorites ?? true;
			accepted = connection?.experimental ?? false;
			folder = connection?.project_dir ?? '';
			launchArguments = connection?.launch_arguments ?? '';
			id = connection?.id ?? '';
			problem = '';
			preview = result = null;
			busy = false;
		}
		if (!open && was) testing?.abort();
		was = open;
	});

	// The plan of the manager says how the model runs on this computer, with its saved settings.
	$effect(() => {
		const wanted = model;
		plan = undefined;
		if (!open || !wanted) return;
		api.getModelProfile(wanted).then(
			(state) => wanted === model && (plan = state.recommendation),
			() => undefined
		);
	});

	function input(): ConnectionInput {
		return {
			...(id ? { id } : {}),
			connector: agent?.id ?? '',
			model_id: model,
			project_dir: steps.includes('folder' as never) ? folder.trim() : '',
			launch_arguments: finish === 'run' ? launchArguments.trim() : '',
			include_favorites: agent && listsModels(agent) ? favorites : false,
			experimental: experimental && accepted
		};
	}

	async function browse() {
		try {
			const picked = await api.browseFolder();
			if (!picked.cancelled && picked.path) folder = picked.path;
			problem = '';
		} catch (reason) {
			problem = problemText(reason, agent?.name ?? '', i18n.locale, i18n.t);
		}
	}

	// The last step shows what will be set, so the manager checks the folder and the arguments before it.
	async function next() {
		if (!ready || busy) return;
		problem = '';
		if (steps[step + 1] !== 'end') {
			step++;
			return;
		}
		busy = true;
		try {
			preview = await api.previewConnection(input());
			file = 0;
			result = null;
			step++;
		} catch (reason) {
			problem = problemText(reason, agent?.name ?? '', i18n.locale, i18n.t);
		} finally {
			busy = false;
		}
	}

	function back() {
		testing?.abort();
		problem = '';
		result = null;
		step = Math.max(0, step - 1);
	}

	async function test() {
		if (!agent) return;
		result = null;
		problem = '';
		const controller = new AbortController();
		testing = controller;
		try {
			const answer = await api.testConnection(agent.id, model, controller.signal);
			if (!controller.signal.aborted) result = answer;
		} catch (reason) {
			if (!controller.signal.aborted) problem = problemText(reason, agent.name, i18n.locale, i18n.t);
		} finally {
			if (testing === controller) testing = null;
		}
	}

	async function save() {
		if (!agent || !ready || busy) return;
		busy = true;
		problem = '';
		testing?.abort();
		const name = agent.name;
		try {
			const saved = await api.saveConnection(input());
			// A second try after a start that failed changes the same connection.
			id = saved.connection.id;
			onSaved();
			if (finish === 'run') {
				const loaded = isLoaded(runtimeStatus(live.models, model));
				await api.launchConnection(id);
				toast.show(i18n.t(loaded ? 'agents.opened' : 'agents.openedLoading', { agent: name, model: chosen?.display_name ?? model }));
			} else if (finish === 'export') {
				if (preview) for (const item of filesToSave(agent, preview)) saveFile(item.content, item.name);
				toast.show(i18n.t('agents.exported', { agent: name }));
			} else toast.show(i18n.t('agents.saved', { agent: name }));
			onSaved();
			open = false;
		} catch (reason) {
			problem = problemText(reason, name, i18n.locale, i18n.t);
		} finally {
			busy = false;
		}
	}

	async function copy(text: string) {
		const done = await copyText(text);
		toast.show(i18n.t(done ? 'agent.copied' : 'agent.copyFailed'), done ? {} : { tone: 'error' });
	}

	const testError = (failed: ConnectionTest) =>
		failed.ok || !failed.error ? '' : problemText(new ApiError(503, failed.error.message, failed.error.code), agent?.name ?? '', i18n.locale, i18n.t);
</script>

<Sheet bind:open title={agent ? i18n.t(agent.support === 'export' || !agent.installed ? 'agent.titleExport' : 'agent.title', { agent: agent.name }) : ''}>
	{#snippet tile()}<span class="app-tile on" aria-hidden="true">{agent ? tileOf(agent) : ''}</span>{/snippet}
	{#if agent}
		<Steps steps={stepNames} current={step} label={i18n.t('agent.steps')} />
		{#if now === 'model'}
			<div class="stack" data-step="model">
				<FormField label={i18n.t('agent.model')} {hint}>
					{#snippet children({ id: control, hintId })}<Select block id={control} aria-describedby={hintId} disabled={options.length === 0} {options} bind:value={model} />{/snippet}
				</FormField>
				{#if fit}
					<div>
						<div class="tier" aria-hidden="true"><span class="ram" style:flex={gib(fit.ramBytes)}></span>{#if fit.driveBytes > 0}<span class="ssd" style:flex={gib(fit.driveBytes)}></span>{/if}{#if fit.freeBytes > 0}<span style:flex={gib(fit.freeBytes)}></span>{/if}</div>
						<div class="legend-row muted">
							<span><span class="sw ram"></span>{i18n.t('agent.inMemory', { size: formatBytes(i18n.locale, fit.ramBytes) })}</span>
							{#if fit.driveBytes > 0}<span><span class="sw ssd"></span>{i18n.t('agent.fromDrive', { size: formatBytes(i18n.locale, fit.driveBytes) })}</span>{/if}
						</div>
					</div>
				{/if}
				{#if listsModels(agent)}
					<div>
						<label class="check"><input type="checkbox" bind:checked={favorites} />{i18n.t('agent.favorites')}</label>
						{#if experimental}<LevelGate min="advanced"><div class="sub muted">{i18n.t('agent.favoritesTwo')}</div></LevelGate>{/if}
					</div>
				{/if}
				{#if experimental}
					<div class="callout">
						<Icon name="alert" />
						<div><b>{i18n.t('agent.experimentalTitle')}</b>{' '}{i18n.t('agent.experimental')}<label class="check confirm"><input type="checkbox" bind:checked={accepted} />{i18n.t('agent.experimentalOk')}</label></div>
					</div>
				{/if}
			</div>
		{:else if now === 'folder'}
			<div class="stack" data-step="folder">
				<FormField label={i18n.t('agent.folder')} hint={i18n.t('agent.folderHint')}>
					{#snippet children({ id: control, hintId })}
						<div class="input-row">
							<TextField id={control} variant="mono" spellcheck={false} aria-describedby={hintId} bind:value={folder} oninput={() => (problem = '')} />
							<Button onclick={() => void browse()}>{i18n.t('agent.folderPick')}</Button>
						</div>
					{/snippet}
				</FormField>
				{#if finish === 'run'}
					<LevelGate min="advanced">
						<FormField label={i18n.t('agent.arguments')} hint={i18n.t('agent.argumentsHint')}>
							{#snippet children({ id: control, hintId })}<TextField id={control} variant="mono" spellcheck={false} aria-describedby={hintId} bind:value={launchArguments} oninput={() => (problem = '')} />{/snippet}
						</FormField>
					</LevelGate>
				{/if}
				<div class="callout info"><Icon name="info" /><div>{i18n.t('agent.folderInfo')}</div></div>
			</div>
		{:else}
			<div class="stack" data-step="end">
				{#if preview && shownFile}
					<LevelGate min="advanced">
						<div class="fld">
							<span class="lbl">{i18n.t('agent.files')}</span>
							<CodeBlock id="{uid}-file" text={shownFile.content} copyLabel={i18n.t('agent.copy')} onCopy={(text) => void copy(text)}>
								{#snippet head()}
									<div class="file-tabs" role="group" aria-label={i18n.t('agent.filesLabel')}>
										{#each preview?.files ?? [] as item, index (item.name)}<button type="button" aria-pressed={item === shownFile} aria-controls="{uid}-file" onclick={() => (file = index)}>{item.name}</button>{/each}
									</div>
								{/snippet}
							</CodeBlock>
						</div>
					</LevelGate>
				{/if}
				{#if blocked}
					<div class="callout err"><Icon name="alert" /><div>{i18n.t(blocked, { agent: agent.name })}</div></div>
				{:else if changesSettings(agent)}
					<div class="callout info"><Icon name="info" /><div>{i18n.t('agent.settingsInfo', { agent: agent.name })}</div></div>
				{/if}
				{#each noteKeys(preview?.notes ?? []) as note (note)}
					<div class="callout info"><Icon name="info" /><div>{i18n.t(note, { agent: agent.name })}</div></div>
				{/each}
				<div class="inline-actions">
					{#if testing}
						<Button icon="stop" onclick={() => testing?.abort()}>{i18n.t('agent.testCancel')}</Button>
					{:else}
						<Button icon="play" disabled={busy} onclick={() => void test()}>{i18n.t('agent.test')}</Button>
					{/if}
					<span class="testing muted" role="status">{#if testing}<span class="gen-dot"></span>{testText}{/if}</span>
				</div>
				<div class="outcome" role="status">
					{#if result?.ok}
						<div class={['callout', result.tool_called && 'ok']}>
							<Icon name={result.tool_called ? 'check' : 'alert'} />
							<div>{i18n.t(result.tool_called ? 'agent.testOk' : 'agent.testNoTool', { seconds: formatNumber(i18n.locale, result.ms / 1000) })}</div>
						</div>
					{:else if result && !result.cancelled}
						<div class="callout err"><Icon name="alert" /><div>{i18n.t('agent.testFailed', { error: testError(result) })}</div></div>
					{/if}
				</div>
			</div>
		{/if}
		{#if problem}<div class="callout err" role="alert"><Icon name="alert" /><div>{problem}</div></div>{/if}
	{/if}
	{#snippet footer()}
		<Button disabled={step === 0 || busy} onclick={back}>{i18n.t('common.back')}</Button>
		<span class="grow"></span>
		<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button>
		{#if now === 'end'}
			<Button variant="primary" disabled={!ready || busy} onclick={() => void save()}>{i18n.t(finish === 'run' ? 'agent.saveRun' : finish === 'export' ? 'agent.saveExport' : 'common.save')}</Button>
		{:else}
			<Button variant="primary" disabled={!ready || busy} onclick={() => void next()}>{i18n.t('common.next')}</Button>
		{/if}
	{/snippet}
</Sheet>

<style>
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.check.confirm { margin-top: 8px; }
	.sub { font-size: 12px; line-height: 1.55; margin-top: 4px; margin-inline-start: 28px; }
	.file-tabs { display: flex; gap: 2px; min-width: 0; overflow-x: auto; }
	.file-tabs button { height: 26px; padding-inline: 10px; border-radius: 7px; font: 12px var(--font-mono); color: var(--text-2); }
	.file-tabs button[aria-pressed="true"] { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
	.testing { display: inline-flex; align-items: center; gap: 6px; }
	.testing:empty, .outcome:empty { display: none; }
</style>
