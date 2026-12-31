<script lang="ts">
	import { onMount, tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import '$lib/i18n/messages/he-help';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n, useUiScope } from '$lib/state/ui-scope';
	import { ago } from '$lib/time';
	import { useChat } from './chat.svelte';
	import Place from './Place.svelte';
	import type { ConversationSummary } from './types';

	// The recycle bin: every deleted conversation, with the days it has left, to restore it or to delete it for good.
	interface Props {
		// The end of the head of the chat, for the explanation and the button of this screen.
		headEnd: HTMLElement | null;
	}

	let { headEnd }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const explain = useExplain();
	const scope = useUiScope();
	const toast = useToast();
	const DAY = 24 * 60 * 60 * 1000;
	// The row that waits for a yes before it is deleted.
	let asking = $state('');
	let emptying = $state(false);
	let busy = $state(false);
	const now = Date.now();
	let list = $state<HTMLElement | null>(null);

	const days = $derived(live.application?.trash_days ?? 30);
	const none = $derived(chat.trash.length === 0);
	const words = $derived(days === 0 ? explain('bin.aboutNever') : explain('bin.about', { count: days }));
	const nameOf = (item: ConversationSummary) => item.name || i18n.t('chat.untitled');

	onMount(() => void chat.refresh());

	function about(item: ConversationSummary): string {
		const deleted = item.deleted_at ?? 0;
		if (!deleted) return i18n.t('bin.noDate');
		const when = i18n.t('bin.deleted', { when: ago(i18n.locale, i18n.t, deleted, now) });
		if (days === 0) return when;
		// One that was deleted while this screen is open has all its days.
		const left = Math.min(days, Math.max(0, Math.ceil((deleted + days * DAY - now) / DAY)));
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
		document.querySelector<HTMLElement>(`[data-bin-ask="${CSS.escape(from)}"]`)?.focus();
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
{#snippet emptyAll()}<Button variant="danger" icon="trash" disabled={busy} data-bin-empty onclick={() => (emptying = true)}>{i18n.t('bin.empty')}</Button>{/snippet}
<Place place="bin" {headEnd} short={none ? undefined : words.short} help={words.help} action={none ? undefined : emptyAll}>
	{#if none}
		<div class="empty">
			<div>
				<span class="sign"><Icon name="trash" /></span>
				<h2>{i18n.t('bin.none')}</h2>
				<p>{words.short}</p>
			</div>
		</div>
	{:else}
		<ul class="rows" aria-label={i18n.t('chat.bin')} bind:this={list}>
			{#each chat.trash as item, index (item.id)}
				<li>
					<div class="what">
						<div class="t one-line"><bdi>{nameOf(item)}</bdi></div>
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
</Place>
<ConfirmDialog bind:open={emptying} title={i18n.t('bin.empty')} confirm={i18n.t('bin.emptyYes')} onConfirm={() => void empty()}><p>{i18n.t('bin.emptyAsk', { count: chat.trash.length })}</p></ConfirmDialog>

<style>
	.rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); }
	li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 12px 16px; }
	li + li { border-top: 1px solid var(--line-soft); }
	.t { font-weight: 600; font-size: 14px; }
	.sub { font-size: 12px; color: var(--text-2); margin-top: 2px; }
	.acts-row { display: flex; align-items: center; gap: 4px; }
	.confirm { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--danger); }
	.empty { height: auto; padding-block: 12vh 40px; }
	.sign { display: inline-grid; place-items: center; width: 56px; height: 56px; border-radius: 50%; --corner: round; background: var(--fill); color: var(--text-2); }
	.sign :global(svg.i) { width: 24px; height: 24px; }
</style>
