<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { useCompact } from './compact-actions';

	// What stopped an answer (3.28), and a model that cannot answer (3.35). Problems with saving or the import
	// from the old UI show as messages at the bottom instead, as they do not stop the work.
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const copied = useCopied();
	const compact = useCompact();

	const now = $derived(chat.error && ['engine', 'unavailable', 'context'].includes(chat.error.kind) ? chat.error : null);
	const shown = lasting(() => now);
	const error = $derived(shown.value);
	const name = $derived(error?.model ? (live.library?.models.find((entry) => entry.id === error.model)?.display_name ?? error.model) : '');
	const title = $derived(!error ? '' : error.kind === 'context' ? i18n.t('full.title') : error.kind === 'engine' ? i18n.t('chat.errorTitle') : error.model ? i18n.t('chat.unavailableTitle') : i18n.t('chat.noModelTitle'));
	const last = $derived(chat.path.findLast((message) => message.role === 'assistant'));

	function close() {
		chat.error = null;
	}

	async function copy() {
		if (!error) return;
		const lines = [title, error.message, error.code ? `${i18n.t('chat.errorCode')}: ${error.code}` : '', name ? `${i18n.t('chat.errorModel')}: ${name}` : ''].filter(Boolean);
		try {
			await navigator.clipboard.writeText(lines.join('\n'));
			copied.mark();
			toast.say(i18n.t('chat.detailsCopied'));
		} catch {
			toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		}
	}

	function retry() {
		close();
		if (last) void chat.retry(last.id);
	}

	async function choose() {
		close();
		await tick();
		chat.askForModel();
	}

	const reason = $derived(error?.reason ?? 'conversation');
	const project = $derived(reason === 'project' ? chat.current?.project : undefined);

	function toProject() {
		const id = project;
		close();
		if (id) void goto(`#/chat/project/${id}`);
	}

	function compactIt() {
		const id = chat.current?.id;
		close();
		if (id) void compact.now(id);
	}

	function toModels() {
		close();
		void goto(error?.model ? `#/models/${encodeURIComponent(error.model)}` : '#/models');
	}
</script>

<Dialog open={now !== null} size={error?.kind === 'engine' ? 'medium' : 'small'} {title} onOpenChange={(open) => !open && close()}>
	{#if error?.kind === 'context'}
		<p>{i18n.t(reason === 'message' ? 'full.message' : reason === 'project' ? 'full.project' : 'full.conversation', { model: name })}</p>
	{:else if error?.kind === 'engine'}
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
		<Button variant="ghost" onclick={close}>{i18n.t('common.close')}</Button>
		<span class="grow"></span>
		{#if error?.kind === 'context'}
			<Button onclick={() => void choose()}>{i18n.t('chat.chooseModel')}</Button>
			<Button onclick={toModels}>{i18n.t('full.toModel')}</Button>
			{#if project}<Button variant="primary" icon="folder" onclick={toProject}>{i18n.t('full.toProject')}</Button>
			{:else if reason === 'conversation'}<Button variant="primary" icon="layers" onclick={compactIt}>{i18n.t('chat.compact')}</Button>{/if}
		{:else if error?.kind === 'engine'}
			<Button icon={copied.icon()} onclick={() => void copy()}>{i18n.t('chat.copyDetails')}</Button>
			{#if last}<Button variant="primary" icon="refresh" onclick={retry}>{i18n.t('chat.retry')}</Button>{/if}
		{:else}
			<Button onclick={toModels}>{i18n.t('chat.ncToModels')}</Button>
			<Button variant="primary" onclick={() => void choose()}>{i18n.t('chat.chooseModel')}</Button>
		{/if}
	{/snippet}
</Dialog>

<style>
	p { margin: 0; line-height: 1.65; }
	.detail { display: grid; gap: 4px; }
	.k { font-size: 12px; font-weight: 600; color: var(--text-2); }
	.v { margin: 0; font-size: 13px; }
	pre.v, code.v { font: 13px/1.6 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; padding: 10px 12px; border-radius: var(--r-s); background: var(--code-bg); direction: ltr; text-align: start; }
</style>
