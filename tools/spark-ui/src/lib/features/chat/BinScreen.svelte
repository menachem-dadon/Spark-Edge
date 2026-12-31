<script lang="ts">
	import { onMount, tick } from 'svelte';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import ScreenTitle from '$lib/design-system/components/ScreenTitle.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import '$lib/i18n/messages/he-help';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n, useUiScope } from '$lib/state/ui-scope';
	import { ago } from '$lib/time';
	import { useChat } from './chat.svelte';
	import { wayBack } from './places';
	import type { ConversationSummary } from './types';

	// The recycle bin: every deleted conversation, with the days it has left, to restore it or to delete it for good.
	const chat = useChat();
	const live = useLive();
	const shell = useShell();
	const i18n = useI18n();
	const explain = useExplain();
	const scope = useUiScope();
	const toast = useToast();
	const DAY = 24 * 60 * 60 * 1000;
	// The row, or the whole bin, that waits for a yes before it is deleted.
	let asking = $state('');
	let busy = $state(false);
	const now = Date.now();
	let list = $state<HTMLElement | null>(null);

	const days = $derived(live.application?.trash_days ?? 30);
	const nameOf = (item: ConversationSummary) => item.name || i18n.t('chat.untitled');

	onMount(() => void chat.refresh());

	function about(item: ConversationSummary): string {
		const deleted = item.deleted_at ?? 0;
		if (!deleted) return i18n.t('bin.noDate');
		const when = i18n.t('bin.deleted', { when: ago(i18n.locale, i18n.t, deleted, now) });
		if (days === 0) return when;
		const left = Math.max(0, Math.ceil((deleted + days * DAY - now) / DAY));
		return `${when} \u00b7 ${left ? i18n.t('bin.left', { count: left }) : i18n.t('bin.leftToday')}`;
	}

	// The focus goes to the row that took the place of the one that left, or to the way back.
	async function focusRow(index: number) {
		await tick();
		const rows = list?.querySelectorAll<HTMLElement>('[data-restore]');
		(rows?.[Math.min(index, rows.length - 1)] ?? document.querySelector<HTMLElement>('main a[data-back]'))?.focus();
	}

	async function ask(id: string) {
		asking = id;
		await tick();
		document.querySelector<HTMLElement>('[data-bin-confirm]')?.focus();
	}

	async function cancel() {
		const from = asking;
		asking = '';
		await tick();
		document.querySelector<HTMLElement>(from === 'all' ? '[data-bin-empty]' : `[data-bin-ask="${CSS.escape(from)}"]`)?.focus();
	}

	async function run(index: number, task: () => Promise<string>) {
		if (busy) return;
		busy = true;
		try {
			toast.say(await task());
			asking = '';
		} catch (reason) {
			toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			busy = false;
		}
		await focusRow(index);
	}

	const restore = (item: ConversationSummary, index: number) =>
		run(index, async () => {
			await chat.restore(item.id);
			return i18n.t('chat.restored');
		});

	const remove = (item: ConversationSummary, index: number) => run(index, async () => i18n.t((await chat.removeForever(item.id)) ? 'bin.removed' : 'bin.notThere', { name: nameOf(item) }));

	const empty = () => run(0, async () => i18n.t('bin.emptied', { count: await chat.emptyTrash() }));

	// Esc goes back from the question.
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !asking || scope.away) return;
		event.preventDefault();
		event.stopPropagation();
		void cancel();
	}
</script>

<svelte:window onkeydowncapture={keydown} />
<Page section>
	{#snippet head()}
		<div class="page-head">
			<BackLink href={wayBack(shell.back, chat)} label={i18n.t('chat.goBack')} />
			<div class="grow">
				<ScreenTitle level={2} screen title={i18n.t('chat.bin')} {...days === 0 ? explain('bin.aboutNever') : explain('bin.about', { count: days })} />
			</div>
			<Button variant="danger" icon="trash" disabled={busy || chat.trash.length === 0 || asking === 'all'} data-bin-empty onclick={() => void ask('all')}>{i18n.t('bin.empty')}</Button>
		</div>
	{/snippet}
	{#if asking === 'all'}
		<div class="callout err" role="group" aria-label={i18n.t('bin.empty')}>
			<Icon name="alert" />
			<div>
				{i18n.t('bin.emptyAsk', { count: chat.trash.length })}
				<div class="acts">
					<Button size="sm" variant="danger" disabled={busy} data-bin-confirm onclick={() => void empty()}>{i18n.t('bin.emptyYes')}</Button>
					<Button size="sm" onclick={() => void cancel()}>{i18n.t('common.cancel')}</Button>
				</div>
			</div>
		</div>
	{/if}
	{#if chat.trash.length === 0}
		<p class="muted none">{i18n.t('bin.none')}</p>
	{:else}
		<ul class="rows" aria-label={i18n.t('chat.bin')} bind:this={list}>
			{#each chat.trash as item, index (item.id)}
				<li>
					<div class="what">
						<bdi class="t">{nameOf(item)}</bdi>
						<div class="sub">{about(item)}</div>
					</div>
					{#if asking === item.id}
						<div class="confirm" role="group" aria-label={i18n.t('bin.removeOf', { name: nameOf(item) })}>
							<span>{i18n.t('bin.ask')}</span>
							<Button size="sm" variant="danger" disabled={busy} data-bin-confirm onclick={() => void remove(item, index)}>{i18n.t('bin.yes')}</Button>
							<Button size="sm" onclick={() => void cancel()}>{i18n.t('common.cancel')}</Button>
						</div>
					{:else}
						<div class="acts-row">
							<Button size="sm" icon="undo" disabled={busy} data-restore aria-label={i18n.t('bin.restoreOf', { name: nameOf(item) })} onclick={() => void restore(item, index)}>{i18n.t('bin.restore')}</Button>
							<IconButton size="sm" icon="trash" label={i18n.t('bin.removeOf', { name: nameOf(item) })} disabled={busy} data-bin-ask={item.id} onclick={() => void ask(item.id)} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</Page>

<style>
	.page-head { align-items: flex-start; gap: 12px; margin-block-end: 18px; }
	.grow { flex: 1; min-width: 0; }
	.callout { margin-block-end: 14px; }
	.rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); }
	li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 12px 16px; }
	li + li { border-top: 1px solid var(--line-soft); }
	.t { display: block; font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.sub { font-size: 12px; color: var(--text-2); margin-top: 2px; }
	.acts-row { display: flex; align-items: center; gap: 4px; }
	.confirm { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--danger); }
	.acts { display: flex; gap: 8px; margin-top: 8px; }
	.none { margin: 0; }
</style>
