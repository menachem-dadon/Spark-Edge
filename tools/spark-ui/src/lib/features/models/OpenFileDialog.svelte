<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatBytes } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import { forChat, libraryFit, type Fit } from './model-info';
	import ModelTags from './ModelTags.svelte';
	import { problemKey } from './opened-file';
	import { vendorOf } from './vendors';

	// A model file that the user opened from Windows (wave UI-10): what it is, and what to do with it. Nothing is added or
	// loaded before the user chooses.
	const shell = useShell();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();
	let busy = $state(false);

	const kept = lasting(() => shell.openedFile);
	const file = $derived(kept.value);
	const model = $derived(file?.model);
	const problem = $derived(file?.problem ?? (model?.error ? 'unreadable' : null));
	const known = $derived(file?.known ? live.library?.models.find((item) => item.id === file.known) : undefined);
	const chats = $derived(model ? forChat(model) : false);
	const fit = $derived(model ? libraryFit(model, live.metrics?.memory?.total_bytes ?? 0).fit : 'ok');
	const fitText: Record<Fit, MessageKey> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };

	function close() {
		shell.openedFile = undefined;
	}

	function chat(target: LibraryModel) {
		close();
		actions.chat(target);
	}

	function show(target: LibraryModel) {
		close();
		void goto(`#/models/${encodeURIComponent(target.id)}`);
	}

	async function add(then: (model: LibraryModel) => void) {
		if (!file || busy) return;
		busy = true;
		try {
			const state = await api.addToLibrary(file.path);
			live.apply('library', state);
			const added = state.models.find((item) => item.path === file.path);
			if (!added) return;
			toast.say(i18n.t('open.added', { model: added.display_name }));
			then(added);
		} catch (reason) {
			actions.error(reason);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog open={shell.openedFile !== undefined} title={i18n.t('open.title')} onOpenChange={(open) => !open && close()}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="file" /></span>{/snippet}
	{#if file}
		{#if problem}
			<div class="callout"><Icon name="alert" /><div>{i18n.t(problemKey(problem))}</div></div>
			{#if model?.error || file.error}<pre class="reason">{model?.error || file.error}</pre>{/if}
		{:else if model}
			<div class="model" dir="ltr">
				<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOf(model)} /></span>
				<b><bdi>{known?.display_name ?? model.display_name}</bdi></b>
				<ModelTags {model} name={model.display_name} quant capabilities org />
			</div>
			<dl>
				<div><dt>{i18n.t('open.size')}</dt><dd><bdi>{formatBytes(i18n.locale, model.size_bytes)}</bdi></dd></div>
				<div><dt>{i18n.t('open.fit')}</dt><dd class={['fit-label', fitClass[fit]]}>{i18n.t(fitText[fit])}</dd></div>
			</dl>
			<div class="callout info"><Icon name="info" /><div>{i18n.t(known ? 'open.known' : 'open.new')}{#if !chats}{' '}{i18n.t('open.notChat')}{/if}</div></div>
		{/if}
		<div class="place"><span>{i18n.t('open.path')}</span><bdi class="path" dir="ltr">{file.path}</bdi></div>
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={close}>{i18n.t('common.close')}</Button>
		<span class="grow"></span>
		{#if problem || !model}
			<!-- Only the close button. -->
		{:else if known}
			<Button variant={chats ? 'default' : 'primary'} onclick={() => show(known)}>{i18n.t('open.page')}</Button>
			{#if chats}<Button variant="primary" onclick={() => chat(known)}>{i18n.t('open.chat')}</Button>{/if}
		{:else}
			<Button variant={chats ? 'default' : 'primary'} disabled={busy} onclick={() => void add(show)}>{i18n.t('open.add')}</Button>
			{#if chats}<Button variant="primary" disabled={busy} onclick={() => void add(chat)}>{i18n.t('open.addChat')}</Button>{/if}
		{/if}
	{/snippet}
</Dialog>

<style>
	.model { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.model b { font-size: 16px; margin-inline: 4px 6px; overflow-wrap: anywhere; }
	dl { display: grid; gap: 8px; margin: 0; }
	dl > div { display: flex; gap: 12px; }
	dt { width: 130px; color: var(--text-2); font-size: 13px; }
	dd { margin: 0; font-weight: 600; font-size: 13.5px; }
	.place { display: grid; gap: 4px; font-size: 12px; color: var(--text-2); }
	.path { font: 12.5px/1.6 var(--font-mono); color: var(--text); overflow-wrap: anywhere; text-align: start; user-select: text; }
	.reason { margin: 0; font: 12.5px/1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; padding: 10px 12px; border-radius: 10px; background: var(--code-bg); direction: ltr; text-align: start; }
</style>
