<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// What stopped an answer (3.28), and a model that cannot answer (3.35). Problems with saving or the import
	// from the old UI show as messages at the bottom instead, as they do not stop the work.
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();

	const error = $derived(chat.error?.kind === 'engine' || chat.error?.kind === 'unavailable' ? chat.error : null);
	const name = $derived(error?.model ? (live.library?.models.find((entry) => entry.id === error.model)?.display_name ?? error.model) : '');
	const title = $derived(!error ? '' : error.kind === 'engine' ? i18n.t('chat.errorTitle') : error.model ? i18n.t('chat.unavailableTitle') : i18n.t('chat.noModelTitle'));
	const last = $derived(chat.path.findLast((message) => message.role === 'assistant'));

	function close() {
		chat.error = null;
	}

	async function copy() {
		if (!error) return;
		const lines = [title, error.message, error.code ? `${i18n.t('chat.errorCode')}: ${error.code}` : '', name ? `${i18n.t('chat.errorModel')}: ${name}` : ''].filter(Boolean);
		try {
			await navigator.clipboard.writeText(lines.join('\n'));
			toast.show(i18n.t('chat.detailsCopied'));
		} catch {
			toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		}
	}

	function retry() {
		close();
		if (last) void chat.regenerate(last.id);
	}

	async function choose() {
		close();
		await tick();
		chat.pickerOpen = true;
	}

	function toModels() {
		close();
		void goto(error?.model ? `#/models/${encodeURIComponent(error.model)}` : '#/models');
	}
</script>

<Sheet open={error !== null} {title} onOpenChange={(open) => !open && close()}>
	{#if error?.kind === 'engine'}
		<p>{i18n.t('chat.errorIntro')}</p>
		<div class="detail">
			<div class="k">{i18n.t('chat.errorMessage')}</div>
			<pre class="v">{error.message}</pre>
		</div>
		{#if error.code}<div class="detail"><div class="k">{i18n.t('chat.errorCode')}</div><code class="v">{error.code}</code></div>{/if}
		{#if name}<div class="detail"><div class="k">{i18n.t('chat.errorModel')}</div><bdi class="v">{name}</bdi></div>{/if}
	{:else if error}
		<p class="callout"><Icon name="alert" />{error.model ? i18n.t('chat.unavailableText', { model: name }) : i18n.t('chat.noModelText')}</p>
		{#if error.message}<pre class="v">{error.message}</pre>{/if}
	{/if}
	{#snippet footer()}
		{#if error?.kind === 'engine'}
			{#if last}<Button variant="primary" icon="refresh" onclick={retry}>{i18n.t('chat.retry')}</Button>{/if}
			<Button icon="copy" onclick={() => void copy()}>{i18n.t('chat.copyDetails')}</Button>
		{:else}
			<Button variant="primary" onclick={() => void choose()}>{i18n.t('chat.chooseModel')}</Button>
			<Button onclick={toModels}>{i18n.t('chat.ncToModels')}</Button>
		{/if}
		<span class="grow"></span>
		<Button variant="ghost" onclick={close}>{i18n.t('common.close')}</Button>
	{/snippet}
</Sheet>

<style>
	p { margin: 0; line-height: 1.65; }
	.detail { display: grid; gap: 4px; }
	.k { font-size: 12px; font-weight: 600; color: var(--text-2); }
	.v { margin: 0; font-size: 13px; }
	pre.v, code.v { font: 12.5px/1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; padding: 10px 12px; border-radius: 10px; background: var(--code-bg); direction: ltr; text-align: start; }
</style>
