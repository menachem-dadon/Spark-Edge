<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText } from '$lib/files';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import AgentMark from './AgentMark.svelte';
	import { agentModels, descriptionOf, metaOf } from './agents';
	import type { Agent } from './types';

	let { agent, baseUrl, onClose, onSaved }: { agent: Agent; baseUrl: string; onClose: () => void; onSaved: () => Promise<void> } = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const copied = useCopied();
	const models = $derived(agentModels(live.library?.models ?? []).map((model) => ({ value: model.id, label: model.display_name })));
	const endpoint = $derived(agent.protocol === 'messages' ? baseUrl.replace(/\/v1$/, '') : baseUrl);
	const description = $derived(descriptionOf(agent));
	let path = $state('');
	let model = $state('');
	let busy = $state(false);
	let error = $state('');
	$effect(() => { path = agent.selected_path ?? ''; });

	async function copy(name: string, value: string) {
		if (!(await copyText(value))) return toast.show(i18n.t('agents.copyFailed'), { tone: 'error' });
		copied.mark(name);
		toast.say(i18n.t('agents.copiedValue'));
	}

	async function save() {
		busy = true;
		error = '';
		try {
			await api.setAgentPath(agent.id, path.trim());
			await onSaved();
			onClose();
		} catch (reason) {
			error = i18n.t(reason instanceof ApiError && reason.code === 'program-path-missing' ? 'agents.badPath' : 'agents.pathFailed');
		} finally {
			busy = false;
		}
	}
</script>

<Dialog open title={agent.name} onOpenChange={(value) => { if (!value) onClose(); }}>
	{#snippet tile()}<AgentMark id={agent.id} />{/snippet}
	<p>{metaOf(agent, i18n.t)}</p>
	{#if agent.installations?.length}
		<ul class="installed-list">
			{#each agent.installations as installation, index (index)}
				<li><bdi>{[installation.version, installation.path].filter(Boolean).join(' · ') || agent.name}</bdi></li>
			{/each}
		</ul>
	{/if}
	{#if description}<p>{i18n.t(description)}</p>{/if}
	{#if agent.setup_url}
		<FormField label={i18n.t('agents.apiBase')}>
			{#snippet children({ id })}
				<div class="row"><TextField {id} variant="mono" dir="ltr" value={endpoint} readonly /><Button icon={copied.icon('endpoint')} onclick={() => void copy('endpoint', endpoint)}>{i18n.t('agent.copy')}</Button></div>
			{/snippet}
		</FormField>
		<FormField label={i18n.t('agent.model')}>
			{#snippet children({ id })}
				<div class="row"><Select {id} block options={[{ value: '', label: i18n.t('agent.model') }, ...models]} bind:value={model} /><Button icon={copied.icon('model')} disabled={!model} onclick={() => void copy('model', model)}>{i18n.t('agent.copy')}</Button></div>
			{/snippet}
		</FormField>
		<Button icon="external" href={agent.setup_url}>{i18n.t('agents.setupDocs')}</Button>
	{/if}
	<FormField label={i18n.t('agents.programPath')} hint={i18n.t('agents.pathHint')}>
		{#snippet children({ id, hintId })}<TextField {id} dir="ltr" variant="mono" aria-describedby={hintId} bind:value={path} />{/snippet}
	</FormField>
	{#if error}<p role="alert">{error}</p>{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={onClose}>{i18n.t('common.cancel')}</Button>
		<Button disabled={busy || path.trim() === (agent.selected_path ?? '')} variant="primary" onclick={() => void save()}>{i18n.t('agents.savePath')}</Button>
	{/snippet}
</Dialog>

<style>
	p, .installed-list { margin: 0; overflow-wrap: anywhere; }
	.installed-list { padding-inline-start: 1.25rem; }
	.row { display: flex; align-items: center; gap: 8px; }
	.row > :global(:first-child) { flex: 1; min-width: 0; }
</style>
