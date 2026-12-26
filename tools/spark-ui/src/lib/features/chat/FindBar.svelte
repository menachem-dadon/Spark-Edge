<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { messagesWith } from './find.svelte';
	import { focusComposer, focusFind } from './focus';

	// The words of the search window inside the open conversation: which message shows now, and the way to the others.
	const chat = useChat();
	const i18n = useI18n();
	const find = chat.find;

	// While an answer is being written the conversation does not move to another version, so only this one is searched.
	const found = $derived.by(() => {
		const conversation = chat.current;
		if (!conversation) return [];
		const all = messagesWith(conversation.messages, find.query);
		return chat.isRunning(conversation.id) ? all.filter((id) => chat.path.some((message) => message.id === id)) : all;
	});
	const at = $derived(found.indexOf(find.message));

	// The search window gives the focus away when it closes, so the bar takes it after that.
	$effect(() => {
		void find.opens;
		const timer = setTimeout(() => focusFind());
		return () => clearTimeout(timer);
	});

	function step(by: number) {
		const next = found[at < 0 ? 0 : (at + by + found.length) % found.length];
		if (next) find.show(next);
	}

	function close() {
		find.close();
		focusComposer();
	}

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.preventDefault();
		event.stopPropagation();
		close();
	}
</script>

<!-- Esc on any button of the bar closes it. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="find-bar" role="search" aria-label={i18n.t('find.label')} onkeydown={keydown}>
	<Icon name="search" />
	<bdi class="words">{find.query}</bdi>
	<span class="count" role="status">{found.length === 0 ? i18n.t('find.none') : at < 0 ? i18n.t('find.count', { count: found.length }) : i18n.t('find.place', { number: at + 1, total: found.length })}</span>
	<IconButton size="sm" icon="down" class="prev" label={i18n.t('find.prev')} title={i18n.t('find.prev')} disabled={found.length === 0} onclick={() => step(-1)} />
	<IconButton size="sm" icon="down" label={i18n.t('find.next')} title={i18n.t('find.next')} disabled={found.length === 0} data-find-next onclick={() => step(1)} />
	<IconButton size="sm" icon="x" label={i18n.t('find.close')} title={i18n.t('find.close')} onclick={close} />
</div>

<style>
	.find-bar { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 16px; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: calc(16px + var(--list-now)); border-bottom: 1px solid var(--border); background: var(--layer); font-size: 13px; }
	.find-bar > :global(svg.i) { width: 16px; height: 16px; color: var(--text-2); }
	.words { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
	.find-bar :global(.prev svg.i) { rotate: 180deg; }
	.count { color: var(--text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
