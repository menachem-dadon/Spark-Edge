<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import { listGlide, type ListGlide } from '$lib/design-system/list-glide';
	import { RowWindow, type ListRow } from '$lib/design-system/rows.svelte';
	import { scrollWay } from '$lib/design-system/scroll-way';
	import { readAppearance } from '$lib/state/appearance';
	import { loadFraction } from '$lib/state/engine';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { localeInfo } from '$lib/i18n';
	import '$lib/i18n/messages/he-help';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import ModelRow from './ModelRow.svelte';
	import RenameModel from './RenameModel.svelte';
	import { findHref, type LibraryKind } from './kinds';
	import { look } from './library-look';
	import { filterModels, inUse, runtimeStatus, sortModels, type LibraryFilter, type LibrarySort } from './model-info';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { groupByVendor } from './vendors';
	import type { IconName } from '$lib/design-system/icons';

	interface Props {
		// The category. Another one is another list, so the panel starts again for it.
		kind: LibraryKind;
		actions: ModelActions;
		onAdd: () => void;
		// What is searched. Its field stands beside the categories.
		query: string;
		sort: LibrarySort;
		view: 'list' | 'grid';
	}

	let { kind, actions, onAdd, query = $bindable(), sort = $bindable(), view = $bindable() }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const shell = useShell();

	// The library opens as it was left, when it opens in the same category.
	const same = untrack(() => look.kind === kind.id);
	let filter = $state<LibraryFilter>(same ? look.filter : 'all');
	$effect(() => void Object.assign(look, { kind: kind.id, filter }));
	let renaming = $state<LibraryModel | null>(null);

	const filters: { value: LibraryFilter; label: 'library.filterAll' | 'library.filterFavorites' | 'library.filterLoaded' | 'library.filterVision' | 'library.filterTools'; icon?: IconName }[] = [
		{ value: 'all', label: 'library.filterAll' },
		{ value: 'favorites', label: 'library.filterFavorites', icon: 'star' },
		{ value: 'loaded', label: 'library.filterLoaded' },
		{ value: 'vision', label: 'library.filterVision', icon: 'eye' },
		{ value: 'tools', label: 'library.filterTools', icon: 'tool' }
	];
	const shownFilters = $derived(filters.filter((item) => kind.filters.includes(item.value)));
	const sortOptions = $derived([
		{ value: 'recent' as const, label: i18n.t('library.sortRecent') },
		{ value: 'added' as const, label: i18n.t('library.sortAdded') },
		{ value: 'name' as const, label: i18n.t('library.sortName') },
		{ value: 'size' as const, label: i18n.t('library.sortSize') }
	]);

	const all = $derived((live.library?.models ?? []).filter(kind.holds));
	const collator = $derived(new Intl.Collator(localeInfo[i18n.locale].tag, { numeric: true, sensitivity: 'base' }));
	const shown = $derived(sortModels(filterModels(all, filter, query, live.models), sort, collator));
	const names = $derived(readAppearance(live.ui?.values.appearance).names);
	// A loaded model moves to the "Loaded now" area, alone: the list below keeps its order (wave UI-8.4).
	const active = $derived(filter === 'loaded' ? [] : inUse(shown, live.models));
	const rest = $derived(active.length ? shown.filter((model) => !active.includes(model)) : shown);
	// With "group by maker", every maker gets a heading. The groups keep the chosen order.
	const groups = $derived(names.vendor ? groupByVendor(rest) : [{ vendor: undefined, models: rest }]);

	// The models and the titles over their groups, in one list, so a model that goes to another group keeps its row.
	interface Title {
		group: string;
		text: string;
		count: number;
		vendor?: (typeof groups)[number]['vendor'];
		marked?: boolean;
	}
	type Row = ListRow & { title: Title | null; model: LibraryModel | null; place: number };
	const rows = $derived.by(() => {
		const list: Row[] = [];
		let place = 0;
		const add = (title: Title | null, models: readonly LibraryModel[]) => {
			if (title) list.push({ key: `title-${title.group}`, kind: list.length ? 'title' : 'first title', title, model: null, place: 0 });
			for (const model of models) list.push({ key: model.id, kind: view, title: null, model, place: ++place });
		};
		if (active.length) add({ group: 'loaded', text: i18n.t('library.loadedNow'), count: active.length }, active);
		if (active.length && rest.length && !names.vendor) add({ group: 'all', text: i18n.t('library.allModels'), count: rest.length }, []);
		for (const { vendor, models } of groups) add(names.vendor ? { group: vendor?.id ?? 'other', text: vendor?.name ?? i18n.t('library.vendorOther'), count: models.length, vendor, marked: true } : null, models);
		return list;
	});
	let list = $state<HTMLElement | null>(null);
	// The least width of a card and the space between two cards, as in .model-grid.
	const CARD = 280;
	const GAP = 12;
	const part = new RowWindow<Row>({
		name: untrack(() => `models-${kind.id}`),
		rows: () => rows,
		list: () => list,
		guess: (kind) => ({ list: 68, grid: 212, title: 46 })[kind] ?? 28,
		columns: (width) => (view === 'grid' ? Math.floor((width + GAP) / (CARD + GAP)) : 1),
		wide: (kind) => kind.endsWith('title'),
		gap: () => (view === 'grid' ? GAP : 0),
		whole: 300
	});

	// While the list scrolls, the rows that pass under a pointer that stands still are not marked.
	// It ends a moment after the last move, so the steps of a wheel are one scroll.
	const SCROLLS_MS = 250;
	let scrolls = $state(false);
	let calm = 0;

	// The place in the list comes back in the same picture as the list, and is kept while the user scrolls.
	let opening = same && look.top > 0;
	$effect(() => {
		if (!list) return;
		return untrack(() => {
			const scroller = part.scroller;
			if (!scroller) return;
			if (opening && !shell.arrived) {
				scroller.scrollTop = look.top;
				part.look();
			}
			opening = false;
			look.top = scroller.scrollTop;
			const keep = () => {
				look.top = scroller.scrollTop;
				scrolls = true;
				clearTimeout(calm);
				calm = window.setTimeout(() => (scrolls = false), SCROLLS_MS);
			};
			scroller.addEventListener('scroll', keep, { passive: true });
			return () => scroller.removeEventListener('scroll', keep);
		});
	});

	// A model that starts to load goes up to "Loaded now", and the other rows make room for it. When the load was asked for here, the
	// screen goes there with it.
	let asked = '';
	let glide: ListGlide | undefined;
	let activeWas: string | null = null;
	let moving = false;
	let stopWay: (() => void) | undefined;
	let anchor: { row: Element; top: number } | undefined;
	// The first row in sight that keeps its place among the others. What comes in above it moves nothing on the screen.
	function anchorRow(leaving: readonly string[]) {
		const top = part.scroller!.getBoundingClientRect().top;
		if (list!.getBoundingClientRect().top >= top) return undefined;
		const was = (activeWas ?? '').split('\n');
		for (const row of list!.children as HTMLCollectionOf<HTMLElement>) {
			const box = row.getBoundingClientRect();
			const id = row.dataset.row!;
			if (box.bottom > top && !row.dataset.kind?.endsWith('title') && !leaving.includes(id) && !was.includes(id)) return { row, top: box.top };
		}
		return undefined;
	}
	const activeKey = $derived(live.library ? active.map((model) => model.id).join('\n') : null);
	$effect.pre(() => {
		const key = activeKey;
		untrack(() => {
			if (key === null || activeWas === null || key === activeWas || !list || !part.scroller) return;
			glide ??= listGlide(part.scroller, list);
			glide.before();
			part.hold();
			moving = true;
			// The browser would hold on to the row with the focus, which is the one that leaves its place.
			list.style.overflowAnchor = 'none';
			anchor = anchorRow(key.split('\n'));
		});
	});
	$effect(() => {
		const key = activeKey;
		untrack(() => {
			if (anchor && part.scroller) part.scroller.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top;
			if (moving) requestAnimationFrame(() => requestAnimationFrame(() => list?.style.removeProperty('overflow-anchor')));
			anchor = undefined;
			if (moving) glide?.after(new Set(list?.querySelectorAll(':scope > [data-row^="title-"]')));
			moving = false;
			const came = (key ?? '').split('\n').includes(asked) && !(activeWas ?? '').split('\n').includes(asked);
			activeWas = key;
			if (came) goTo(asked);
		});
	});
	onDestroy(() => {
		clearTimeout(calm);
		stopWay?.();
		glide?.end();
	});

	function goTo(id: string) {
		asked = '';
		const scroller = part.scroller;
		if (!scroller || !list) return;
		const above = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop + scroller.scrollTop;
		// Not at the very edge, so the title of the group shows too.
		const place = () => above + (part.placeOf(id) ?? 0) - scroller.clientHeight / 4;
		const row = list.querySelector<HTMLElement>(`:scope > [data-row="${CSS.escape(id)}"]`);
		// The model goes with the screen, by one clock. Two of them would come apart on a busy computer.
		const far = row ? glide?.take(row) : undefined;
		if (row && far) row.dataset.lead = '';
		const along = (left: number) => {
			if (!row || !far) return;
			row.style.translate = left ? `${(far.aside * left).toFixed(2)}px ${(far.offset * left).toFixed(2)}px` : '';
			if (!left) delete row.dataset.lead;
		};
		stopWay?.();
		along(1);
		stopWay = scrollWay(scroller, place, along);
	}

	const rowActions: ModelActions = $derived({
		...actions,
		load: async (model) => {
			asked = model.id;
			const started = await actions.load(model);
			if (!started && asked === model.id) asked = '';
			return started;
		}
	});

	// A model that just came, or that the user asked to see: nothing may hide it, the screen goes to it, and it is marked for a moment.
	const MARKED_MS = 2600;
	let marked = $state('');
	let unmark = 0;
	$effect(() => {
		const id = shell.arrived;
		if (!id || !list || !all.some((model) => model.id === id)) return;
		untrack(() => {
			if (!shown.some((model) => model.id === id)) {
				query = '';
				filter = 'all';
			}
			shell.arrived = '';
			marked = id;
			clearTimeout(unmark);
			unmark = window.setTimeout(() => (marked = ''), MARKED_MS);
			// The rows of the new list are there in the next frame.
			requestAnimationFrame(() => goTo(id));
		});
	});
	onDestroy(() => clearTimeout(unmark));

	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const helperId = $derived(live.status?.config?.background_model ?? '');
	const wait = waits(() => !live.library);
</script>

<!-- An empty category has nothing to filter. The language models keep the place of the buttons. -->
{#if all.length > 0 || kind.id === 'language'}
<div class="toolbar">
	{#each shownFilters as item (item.value)}
		<button type="button" class="filter" aria-pressed={filter === item.value} onclick={() => (filter = item.value)}>
			{#if item.icon}<Icon name={item.icon} />{/if}{i18n.t(item.label)}
		</button>
	{/each}
	<div class="end">
		<Select class="sort" options={sortOptions} bind:value={sort} aria-label={i18n.t('library.sort')} />
		<Segmented
			label={i18n.t('library.view')}
			options={[
				{ value: 'list', label: i18n.t('library.viewList'), icon: 'list', bare: true },
				{ value: 'grid', label: i18n.t('library.viewGrid'), icon: 'grid', bare: true }
			]}
			bind:value={view}
		/>
	</div>
</div>
{/if}

{#if !live.library || wait.stage === 'shape'}
	<Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind={view === 'list' ? 'rows' : 'tiles'} count={6} height={view === 'list' ? 64 : 150} />
{:else if all.length === 0}
	{@const about = explain(kind.about)}
	<div class="empty-lib">
		<Hive rings={2} size={9} gap={2} width={92} height={84} lit={0.4} />
		<h2>{i18n.t(live.library.models.some((model) => !model.draft_only) || kind.id !== 'language' ? kind.none : 'library.emptyTitle')}</h2>
		<p>{about.short ?? about.help}{#if about.short && about.help}{' '}<Help name={i18n.t('library.emptyTitle')} text={about.help} />{/if}</p>
		<div class="inline-actions">
			<Button icon="folder" onclick={onAdd}>{i18n.t('models.addFromComputer')}</Button>
			<Button variant="primary" icon="download" onclick={() => void goto(findHref(kind.id))}>{i18n.t('models.downloadModel')}</Button>
		</div>
	</div>
{:else if shown.length === 0}
	<p class="muted">{i18n.t('library.noMatch')}</p>
{:else}
	<div class={view === 'list' ? 'model-list' : 'model-grid'} role="list" data-scrolls={scrolls ? '' : undefined} bind:this={list}>
		{#each part.drawn as { key, kind, title, model, place } (key)}
			{#if title}
				<div class="family-line" role="listitem" data-row={key} data-kind={kind} style:margin-block-start={part.space(key)}>
					<h3 class="family" data-group={title.group}>{#if title.marked}<span class="head-mark" aria-hidden="true"><VendorMark vendor={title.vendor} /></span>{/if}<bdi>{title.text}</bdi><span class="count">{title.count}</span></h3>
				</div>
			{:else if model}
				{@const running = live.models.find((entry) => entry.id === model.id)}
				{@const runtime = running?.sparkmoe}
				<ModelRow
					{model}
					status={runtimeStatus(live.models, model.id)}
					failure={runtime?.failure}
					crashes={runtime?.crashes}
					metrics={live.metrics?.models[model.id]}
					loading={loadFraction(running?.status)}
					memoryBytes={memory}
					helper={model.id === helperId}
					{view}
					{names}
					actions={rowActions}
					onRename={(target) => (renaming = target)}
					row={{ role: 'listitem', 'aria-setsize': shown.length, 'aria-posinset': place, 'data-row': key, 'data-kind': kind, 'data-arrived': model.id === marked ? '' : undefined }}
					space={part.space(key)}
					startsLine={part.startsLine(key)}
				/>
			{/if}
		{/each}
	</div>
{/if}

<RenameModel bind:model={renaming} {actions} />

<style>
	.end :global(.sort) { font-size: 13px; }
	.end :global(.sort .field) { height: var(--h-m); min-width: 160px; }
	.model-list, .model-grid { position: relative; }
	/* The model that goes to its new place passes over the others. */
	.model-list > :global([data-lead]), .model-grid > :global([data-lead]) { z-index: 2; }
	/* It fades out by the transition of the row. */
	.model-list > :global([data-arrived]), .model-grid > :global([data-arrived]) { background: var(--accent-soft); box-shadow: inset 0 0 0 2px var(--accent); }
	.family-line { grid-column: 1 / -1; padding: 18px 4px 8px; }
	.family-line:first-child { padding-block-start: 0; }
	.family { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 13px; font-weight: 600; color: var(--text-2); }
	.head-mark { width: 22px; height: 22px; display: grid; place-items: center; }
	.head-mark :global(.vendor-mark) { width: 16px; height: 16px; }
	.family .count { font-size: 12px; font-weight: 600; min-width: 20px; height: 20px; border-radius: 999px; --corner: round; display: inline-grid; place-items: center; padding-inline: 6px; background: var(--surface-2); }
	.model-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
	.empty-lib { display: grid; justify-items: center; gap: 6px; text-align: center; margin-top: 40px; }
	.empty-lib h2 { font: 600 20px/1.3 var(--font-display); margin: 12px 0 0; }
	.empty-lib p { color: var(--text-2); max-width: 460px; margin: 0 0 12px; line-height: 1.75; }
</style>
