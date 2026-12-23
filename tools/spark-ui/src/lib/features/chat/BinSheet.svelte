<script lang="ts">
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { ago } from '$lib/time';
	import { useChat } from './chat.svelte';
	import type { ConversationSummary } from './types';

	// The recycle bin: every deleted conversation, with the days it has left, to restore it or to delete it for good.
	const chat = useChat();
	const live = useLive();
	const shell = useShell();
	const i18n = useI18n();
	const toast = useToast();
	const DAY = 24 * 60 * 60 * 1000;
	// The row, or the whole bin, that waits for a yes before it is deleted.
	let asking = $state('');
	let busy = $state(false);
	let now = $state(Date.now());
	let list = $state<HTMLElement | null>(null);

	const days = $derived(live.application?.trash_days ?? 30);
	const nameOf = (item: ConversationSummary) => item.name || i18n.t('chat.untitled');

	$effect(() => {
		if (!shell.binOpen) return;
		now = Date.now();
		asking = '';
		void chat.refresh();
	});

	function about(item: ConversationSummary): string {
		const deleted = item.deleted_at ?? 0;
		if (!deleted) return i18n.t('bin.noDate');
		const when = i18n.t('bin.deleted', { when: ago(i18n.locale, i18n.t, deleted, now) });
		if (days === 0) return when;
		const left = Math.max(0, Math.ceil((deleted + days * DAY - now) / DAY));
		return `${when} \u00b7 ${left ? i18n.t('bin.left', { count: left }) : i18n.t('bin.leftToday')}`;
	}

	// The focus goes to the row that took the place of the one that left, or to the button that closes the sheet.
	async function focusRow(index: number) {
		await tick();
		const rows = list?.querySelectorAll<HTMLElement>('[data-restore]');
		(rows?.[Math.min(index, rows.length - 1)] ?? document.querySelector<HTMLElement>('[data-bin-close]'))?.focus();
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
			toast.show(await task());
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

	// Esc goes back from the question first, and then closes the sheet.
	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !asking) return;
		event.preventDefault();
		event.stopPropagation();
		void cancel();
	}
</script>

<svelte:window onkeydowncapture={keydown} />
<Sheet bind:open={shell.binOpen} title={i18n.t('chat.bin')}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="trash" /></span>{/snippet}
	<div class="callout info"><Icon name="info" /><div>{days === 0 ? i18n.t('bin.aboutNever') : i18n.t('bin.about', { count: days })}</div></div>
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
	{#snippet footer()}
		<Button variant="danger" icon="trash" disabled={busy || chat.trash.length === 0 || asking === 'all'} data-bin-empty onclick={() => void ask('all')}>{i18n.t('bin.empty')}</Button>
		<span class="grow"></span>
		<Button variant="ghost" data-bin-close onclick={() => (shell.binOpen = false)}>{i18n.t('common.close')}</Button>
	{/snippet}
</Sheet>

<style>
	.rows { list-style: none; margin: 0; padding: 0; }
	li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 0; }
	li + li { border-top: 1px solid var(--border); }
	.t { display: block; font-weight: 600; font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.sub { font-size: 12px; color: var(--text-2); margin-top: 2px; }
	.acts-row { display: flex; align-items: center; gap: 4px; }
	.confirm { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--danger); }
	.acts { display: flex; gap: 8px; margin-top: 8px; }
	.none { margin: 0; }
</style>
