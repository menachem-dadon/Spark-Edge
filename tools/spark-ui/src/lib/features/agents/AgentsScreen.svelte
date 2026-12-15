<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import AreaTabs from '$lib/features/shell/AreaTabs.svelte';
	import { saveFile } from '$lib/files';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { moment } from '$lib/time';
	import AgentCard from './AgentCard.svelte';
	import { changesSettings, connectionOf, filesToSave, finishOf, inputOf, problemText } from './agents';
	import AgentSheet from './AgentSheet.svelte';
	import type { Agent, AgentList, SavedConnection } from './types';

	// Agents (9.x): the coding tools and agents on this computer, how to connect each one to a model, and the saved connections.
	interface Props {
		tab: 'all' | 'saved';
	}

	let { tab }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();

	let list = $state<AgentList | null>(null);
	let loadError = $state('');
	let busy = $state('');
	let sheet = $state(false);
	let agent = $state<Agent | null>(null);
	let connection = $state<SavedConnection | null>(null);

	const connectors = $derived(list?.connectors ?? []);
	const connections = $derived([...(list?.connections ?? [])].sort((a, b) => (b.last_launch_ms ?? 0) - (a.last_launch_ms ?? 0)));
	const installed = $derived(connectors.filter((item) => item.installed && item.support !== 'manual'));
	const available = $derived(connectors.filter((item) => !item.installed || item.support === 'manual'));
	const tabs = $derived([
		{ id: 'all' as const, href: '#/agents', label: i18n.t('agents.tabAll') },
		{ id: 'saved' as const, href: '#/agents/saved', label: i18n.t('agents.tabSaved'), count: connections.length }
	]);
	const modelName = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const agentOf = (saved: SavedConnection) => connectors.find((item) => item.id === saved.connector);
	const fail = (reason: unknown, name: string) => toast.show(problemText(reason, name, i18n.locale, i18n.t), { tone: 'error' });

	async function refresh() {
		list = await api.getConnections();
		loadError = '';
	}

	onMount(() => {
		refresh().catch((reason: unknown) => (loadError = problemText(reason, '', i18n.locale, i18n.t)));
	});

	// One action at a time, so a second click does not open the agent twice.
	async function run(key: string, name: string, task: () => Promise<void>) {
		if (busy) return;
		busy = key;
		try {
			await task();
		} catch (reason) {
			fail(reason, name);
		} finally {
			busy = '';
		}
	}

	const recheck = () =>
		run('recheck', '', async () => {
			await refresh();
			toast.show(installed.length ? i18n.t('agents.rechecked', { count: installed.length }) : i18n.t('agents.recheckedNone'));
		});

	function openSheet(item: Agent, saved: SavedConnection | undefined) {
		agent = item;
		connection = saved ?? null;
		sheet = true;
	}

	const launch = (item: Agent, saved: SavedConnection) =>
		run(saved.id, item.name, async () => {
			const loaded = isLoaded(runtimeStatus(live.models, saved.model_id));
			await api.launchConnection(saved.id);
			toast.show(i18n.t(loaded ? 'agents.opened' : 'agents.openedLoading', { agent: item.name, model: modelName(saved.model_id) }));
			await refresh();
		});

	const exportAgain = (item: Agent, saved: SavedConnection) =>
		run(saved.id, item.name, async () => {
			// Saved again, so a new address of Spark Edge is in the file and in the record.
			await api.saveConnection({ id: saved.id, ...inputOf(saved) });
			const preview = await api.previewConnection(inputOf(saved));
			for (const file of filesToSave(item, preview)) saveFile(file.content, file.name);
			toast.show(i18n.t('agents.exported', { agent: item.name }));
			await refresh();
		});

	const update = (item: Agent, saved: SavedConnection) =>
		run(saved.id, item.name, async () => {
			await api.saveConnection({ id: saved.id, ...inputOf(saved) });
			toast.show(i18n.t('agents.updated', { agent: item.name }));
			await refresh();
		});

	const remove = (item: Agent, saved: SavedConnection) =>
		run(saved.id, item.name, async () => {
			await api.removeConnection(saved.id);
			toast.show(i18n.t(changesSettings(item) ? 'agents.removedRestored' : 'agents.removed', { agent: item.name }), {
				undo: () =>
					void run('undo', item.name, async () => {
						await api.saveConnection(inputOf(saved));
						toast.show(i18n.t('agents.restored', { agent: item.name }));
						await refresh();
					})
			});
			await refresh();
		});
</script>

<div class="page">
	<div class="page-inner">
		<div class="page-head">
			<div>
				<h1 class="page-title">{i18n.t('screen.agents')}</h1>
				<div class="page-sub">{i18n.t('screen.agentsSub')}</div>
			</div>
			<div class="head-actions"><Button icon="refresh" disabled={busy !== ''} onclick={() => void recheck()}>{i18n.t('agents.recheck')}</Button></div>
		</div>
		<AreaTabs area="agents" {tabs} current={tab} label={i18n.t('agents.areas')} />

		<div id="agents-panel" role="tabpanel" aria-labelledby="agents-tab-{tab}" data-tab={tab}>
			{#if list === null && loadError}
				<div class="callout err first"><Icon name="alert" /><div>{i18n.t('agents.loadFailed', { error: loadError })}</div></div>
			{:else if list === null}
				<p class="muted first" role="status">{i18n.t('agents.loading')}</p>
			{:else if tab === 'all'}
				<h2 class="section-title">{i18n.t('agents.installed')}</h2>
				{#if installed.length === 0}<p class="muted none-yet">{i18n.t('agents.noneInstalled')}</p>{/if}
				<div class="cards">
					{#each installed as item (item.id)}
						{@const saved = connectionOf(item, connections)}
						<AgentCard agent={item} connected={saved ? modelName(saved.model_id) : ''} onOpen={() => openSheet(item, saved)} />
					{/each}
				</div>
				<h2 class="section-title">{i18n.t('agents.available')}</h2>
				<div class="cards">
					{#each available as item (item.id)}
						{@const saved = connectionOf(item, connections)}
						<AgentCard agent={item} connected={saved ? modelName(saved.model_id) : ''} onOpen={() => openSheet(item, saved)} />
					{/each}
					<div class="acard dashed">
						<div class="acard-head">
							<span class="app-tile" aria-hidden="true"><Icon name="plus" /></span>
							<div class="grow"><h3 class="acard-name">{i18n.t('agents.other')}</h3><div class="acard-meta">{i18n.t('agents.otherMeta')}</div></div>
						</div>
						<p class="desc">{i18n.t('agents.otherDesc')}</p>
						<div class="acard-foot"><Button size="sm" icon="server" onclick={() => void goto('#/server')}>{i18n.t('agents.toDetails')}</Button></div>
					</div>
				</div>
			{:else if connections.length === 0}
				<div class="none"><h2>{i18n.t('agents.savedEmpty')}</h2><p>{i18n.t('agents.savedEmptyText')}</p></div>
			{:else}
				<div class="table-card first">
					<table class="tbl">
						<thead>
							<tr>
								<th scope="col">{i18n.t('agents.colAgent')}</th><th scope="col">{i18n.t('agents.colModel')}</th><th scope="col">{i18n.t('agents.colFolder')}</th><th scope="col">{i18n.t('agents.colLaunched')}</th>
								<th scope="col">{i18n.t('agents.colActions')}</th>
							</tr>
						</thead>
						<tbody>
							{#each connections as saved (saved.id)}
								{@const item = agentOf(saved)}
								<tr data-connection={saved.connector}>
									<td><b>{item?.name ?? saved.connector}</b>{#if saved.outdated}{' '}<span class="warn-chip">{i18n.t('agents.outdated')}</span>{/if}</td>
									<td><bdi>{modelName(saved.model_id)}</bdi></td>
									{#if saved.project_dir}<td class="mono" title={saved.project_dir}><span class="path">{saved.project_dir}</span></td>{:else}<td class="muted">{i18n.t('agents.noFolder')}</td>{/if}
									<td>{saved.last_launch_ms ? moment(i18n.locale, i18n.t, saved.last_launch_ms) : i18n.t('agents.neverLaunched')}</td>
									<td>
										{#if item}
											<div class="inline-actions">
												{#if finishOf(item) === 'run' && !saved.outdated}
													<Button size="sm" icon="play" disabled={busy !== ''} aria-label={i18n.t('agents.runFor', { agent: item.name })} onclick={() => void launch(item, saved)}>{i18n.t('agents.run')}</Button>
												{:else if finishOf(item) === 'export'}
													<Button size="sm" icon="download" disabled={busy !== ''} aria-label={i18n.t('agents.exportFor', { agent: item.name })} onclick={() => void exportAgain(item, saved)}>{i18n.t('agents.exportAgain')}</Button>
												{:else if saved.outdated}
													<Button size="sm" icon="refresh" disabled={busy !== ''} aria-label={i18n.t('agents.updateFor', { agent: item.name })} onclick={() => void update(item, saved)}>{i18n.t('agents.update')}</Button>
												{/if}
												<IconButton size="sm" icon="edit" label={i18n.t('agents.editFor', { agent: item.name })} onclick={() => openSheet(item, saved)} />
												<IconButton size="sm" icon="trash" disabled={busy !== ''} label={i18n.t('agents.removeFor', { agent: item.name })} onclick={() => void remove(item, saved)} />
											</div>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<div class="callout info note"><Icon name="info" /><div>{i18n.t('agents.savedInfo')}</div></div>
			{/if}
		</div>
	</div>
</div>
<AgentSheet bind:open={sheet} {agent} {connection} onSaved={() => void refresh().catch(() => undefined)} />

<style>
	.first { margin-top: 16px; }
	.note { margin-top: 12px; }
	.none-yet { margin: 0 2px 12px; font-size: 13px; }
	.path { display: inline-block; max-width: 320px; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
	.none { padding: 48px 24px; text-align: center; color: var(--text-2); }
	.none h2 { font: 600 18px/1.3 var(--font-display); color: var(--text); margin: 0 0 6px; }
	.none p { margin: 0 auto; max-width: 480px; line-height: 1.7; }
</style>
