<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { saveFile } from '$lib/files';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { usePrompts } from '$lib/features/prompts/prompts.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useSampling } from '$lib/features/sampling/sampling.svelte';
	import { exportConversations, importConversations, importProjects, importPrompts, importSampling, type Transfer, type TransferResult } from './transfer';

	// Chooses which conversations go into a file, or come from one (3.30).
	interface Props {
		// null: closed. An empty list of items is for the export, which shows the conversations of the list.
		mode: { kind: 'export' } | ({ kind: 'import' } & Transfer) | null;
		onClose: () => void;
	}

	let { mode: asked, onClose }: Props = $props();
	const kept = lasting(() => asked);
	const mode = $derived(kept.value);
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	const library = usePrompts();
	const store = useProjects();
	const profiles = useSampling();
	let query = $state('');
	let chosen = $state<Set<string>>(new Set());
	// The prompts that a backup has with its conversations.
	let withPrompts = $state(true);
	const prompts = $derived(mode?.kind === 'import' ? mode.prompts : []);
	// And its projects. They come in before their conversations, so each one finds its place.
	let withProjects = $state(true);
	const projects = $derived(mode?.kind === 'import' ? mode.projects : []);
	// And its sampling profiles, also before the conversations that use them.
	let withSampling = $state(true);
	const sampling = $derived(mode?.kind === 'import' ? mode.sampling : []);
	let progress = $state<{ done: number; total: number } | null>(null);
	let controller: AbortController | null = null;

	interface Row {
		key: string;
		name: string;
		messages: number;
		at: number;
		exists: boolean;
	}
	const rows = $derived.by((): Row[] => {
		if (mode?.kind === 'import') {
			return mode.items.map(({ conversation }, index) => ({
				key: String(index),
				name: conversation.name,
				messages: conversation.messages.filter((message) => message.role === 'user' || message.role === 'assistant').length,
				at: conversation.updated_at,
				exists: chat.list.some((item) => item.id === conversation.id)
			}));
		}
		return chat.list.map((item) => ({ key: item.id, name: item.name, messages: item.messages, at: item.updated_at, exists: false }));
	});
	const shown = $derived(rows.filter((row) => row.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
	const all = $derived(shown.length > 0 && shown.every((row) => chosen.has(row.key)));
	const some = $derived(!all && shown.some((row) => chosen.has(row.key)));
	const date = $derived(new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium' }));

	// Every conversation is chosen when the window opens.
	$effect.pre(() => {
		if (!asked) return;
		untrack(() => {
			query = '';
			progress = null;
			withPrompts = true;
			withProjects = true;
			withSampling = true;
			chosen = new Set(rowKeys());
		});
	});

	const nothing = $derived(chosen.size === 0 && !(withPrompts && prompts.length > 0) && !(withProjects && projects.length > 0) && !(withSampling && sampling.length > 0));

	function rowKeys(): string[] {
		return mode?.kind === 'import' ? mode.items.map((_, index) => String(index)) : chat.list.map((item) => item.id);
	}

	function toggle(keys: readonly string[], on: boolean) {
		const next = new Set(chosen);
		for (const key of keys) if (on) next.add(key);
			else next.delete(key);
		chosen = next;
	}

	function close() {
		controller?.abort();
		controller = null;
		onClose();
	}
	onDestroy(() => controller?.abort());

	function report(main: string, result: TransferResult, more: string[] = []) {
		const parts = [result.done ? main : '', ...more];
		if (result.failed) parts.push(i18n.t(mode?.kind === 'import' ? 'data.importFailedSome' : 'data.exportFailedSome', { count: result.failed }));
		if (result.missing) parts.push(i18n.t('data.missingFiles', { count: result.missing }));
		toast.show(parts.filter(Boolean).join(' '), result.failed ? { tone: 'error' } : {});
	}

	async function start() {
		if (!mode || nothing) return;
		const { signal } = (controller = new AbortController());
		const onProgress = (done: number, total: number) => (progress = { done, total });
		const keys = rows.filter((row) => chosen.has(row.key)).map((row) => row.key);
		try {
			if (mode.kind === 'import') {
				const { items } = mode;
				const more: string[] = [];
				if (withProjects && projects.length) {
					const added = await importProjects(projects);
					await store.load(true);
					if (added.done) more.push(i18n.t('data.projectsImported', { count: added.done }));
					if (added.skipped) more.push(i18n.t('data.projectsSkipped', { count: added.skipped }));
					if (added.failed) more.push(i18n.t('data.projectsFailed', { count: added.failed }));
				}
				if (withSampling && sampling.length) {
					const added = await importSampling(sampling);
					await profiles.load(true);
					if (added.done) more.push(i18n.t('data.samplingImported', { count: added.done }));
					if (added.skipped) more.push(i18n.t('data.samplingSkipped', { count: added.skipped }));
					if (added.failed) more.push(i18n.t('data.samplingFailed', { count: added.failed }));
				}
				const taken = new Set(chat.list.map((item) => item.id));
				const result = await importConversations(keys.map((key) => items[Number(key)]).filter((item) => item !== undefined), taken, onProgress, signal);
				await chat.refresh();
				if (withPrompts && prompts.length) {
					// The first read of a new library adds the examples, so they are there before the prompts of the file.
					await library.load();
					const added = await importPrompts(prompts);
					await library.load(true);
					if (added.done) more.push(i18n.t('data.promptsImported', { count: added.done }));
					if (added.skipped) more.push(i18n.t('data.promptsSkipped', { count: added.skipped }));
					if (added.failed) more.push(i18n.t('data.promptsFailed', { count: added.failed }));
				}
				report(i18n.t('data.imported', { count: result.done }), result, more);
			} else {
				const result = await exportConversations(keys, onProgress, signal);
				const name = `spark-edge-conversations-${new Date().toISOString().slice(0, 10)}.jsonl`;
				if (result.done) saveFile(result.blob, name);
				report(i18n.t('data.exported', { count: result.done, file: name }), result);
			}
			onClose();
		} catch (reason) {
			if (!signal.aborted) toast.show(i18n.t(mode?.kind === 'import' ? 'data.importStopped' : 'data.exportFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			progress = null;
		}
	}
</script>

<Dialog open={asked !== null} filled={progress !== null} title={i18n.t(mode?.kind === 'import' ? 'data.importTitle' : 'data.exportTitle')} onOpenChange={(open) => !open && close()}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name={mode?.kind === 'import' ? 'upload' : 'download'} /></span>{/snippet}
	{#if projects.length}
		<label class="check every"><input type="checkbox" bind:checked={withProjects} disabled={progress !== null} /><span><b>{i18n.t('data.projectsToo', { count: projects.length })}</b></span></label>
	{/if}
	{#if prompts.length}
		<label class="check every"><input type="checkbox" bind:checked={withPrompts} disabled={progress !== null} /><span><b>{i18n.t('data.promptsToo', { count: prompts.length })}</b></span></label>
	{/if}
	{#if sampling.length}
		<label class="check every"><input type="checkbox" bind:checked={withSampling} disabled={progress !== null} /><span><b>{i18n.t('data.samplingToo', { count: sampling.length })}</b></span></label>
	{/if}
	{#if rows.length === 0 && prompts.length === 0 && projects.length === 0 && sampling.length === 0}
		<p class="muted">{i18n.t('data.none')}</p>
	{:else if rows.length > 0}
		{#if rows.length > 8}<TextField search placeholder={i18n.t('data.filter')} aria-label={i18n.t('data.filter')} bind:value={query} />{/if}
		<label class="check every"><input type="checkbox" checked={all} indeterminate={some} disabled={progress !== null} onchange={(event) => toggle(shown.map((row) => row.key), event.currentTarget.checked)} /><span><b>{i18n.t('data.all')}</b> <span class="muted" role="status">{i18n.t('data.selected', { count: chosen.size })}</span></span></label>
		<div class="list" role="group" aria-label={i18n.t('data.choose')}>
			{#each shown as row (row.key)}
				<label class="check"><input type="checkbox" checked={chosen.has(row.key)} disabled={progress !== null} onchange={(event) => toggle([row.key], event.currentTarget.checked)} /><span class="text"><bdi class="name">{row.name || i18n.t('chat.untitled')}</bdi><span class="muted">{[date.format(row.at), i18n.t('data.messages', { count: row.messages }), row.exists ? i18n.t('data.exists') : ''].filter(Boolean).join(' \u00b7 ')}</span></span></label>
			{/each}
		</div>
	{/if}
	{#if progress}<p class="working" role="status"><span class="gen-dot" aria-hidden="true"></span>{i18n.t(mode?.kind === 'import' ? 'data.importing' : 'data.exporting', progress)}</p>{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={close}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={nothing || progress !== null} onclick={() => void start()}>{i18n.t(mode?.kind === 'import' ? 'data.import' : 'data.export')}</Button>
	{/snippet}
</Dialog>

<style>
	.every { padding: 4px 14px; }
	.list { display: grid; border: 1px solid transparent; border-radius: var(--r-s); overflow: hidden; background: var(--inner); }
	.list .check { padding: 10px 14px; }
	.list .check + .check { border-top: 1px solid var(--line-soft); }
	.list .check:hover { background: var(--fill-hover); }
	.text { display: grid; gap: 2px; min-width: 0; }
	.name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.text .muted { font-size: 12px; }
	.working { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 13px; }
</style>
