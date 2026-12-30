<script module lang="ts">
	import { drawOrder } from './suggestions';

	// Drawn once each time the app opens, so the recommended models stay the same between visits to the screen.
	const order = drawOrder();
</script>

<script lang="ts">
	import '$lib/i18n/messages/he-discover';
	import { onMount, untrack } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { DownloadSettings, Hardware } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { downloadSpace, driveRead } from '$lib/features/onboarding/picks';
	import { useLive } from '$lib/state/live.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { readDiscoverInput } from './discover-input';
	import { working } from './downloads';
	import OfferCardView from './OfferCard.svelte';
	import { arrived, MOST_SAVED, offerOfSearch, offerOfSuggestion, orderSaved, placeOf, readSaved, type Computer, type Offer, type SavedModel } from './offers';
	import { CardQueue, OfferCard, unknownRepo } from './offers.svelte';
	import { suggestionsFor } from './suggestions';

	interface Props {
		actions: ModelActions;
		// What the box holds when the screen opens.
		find?: string;
	}

	let { actions, find = '' }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const prefs = usePreferences();
	const toast = useToast();

	let settings = $state<DownloadSettings | null>(null);
	// One box (wave UI-8.4): words to search, a repository (owner/name or its link), or a link to a GGUF file.
	let query = $state(untrack(() => find));
	let results = $state.raw<OfferCard[] | null>(null);
	let searching = $state(false);
	let searchError = $state('');
	let sequence = 0;
	let field = $state<HTMLInputElement | null>(null);
	// The card whose table of versions is open, and the one whose download starts now.
	let opened = $state('');
	let starting = $state('');

	// The box is ready for typing when the screen opens. A tab or a button that holds the focus keeps it.
	function start() {
		if (!document.activeElement || document.activeElement === document.body) field?.focus({ preventScroll: true });
	}
	onMount(start);
	afterNavigate(start);

	$effect(() => {
		api.getDownloadSettings().then(
			(value) => (settings = value),
			() => (settings = null)
		);
	});
	const off = $derived(settings?.huggingface === false);
	const input = $derived(readDiscoverInput(query));

	// The memory and the drive of this computer, from the manager. The room on the drive is asked again when a download starts or
	// ends and when a model leaves, and what still has to come for the downloads on the way is not free.
	let hardware = $state.raw<Hardware | null>(null);
	let checked = $state(false);
	let free = $state<number>();
	const jobs = $derived(live.downloads?.jobs ?? []);
	const moves = $derived(`${jobs.map((job) => `${job.id} ${working(job)}`).join()}|${live.library?.models.length ?? 0}`);
	$effect(() => {
		void moves;
		let gone = false;
		api.getMachine()
			.then((value) => {
				if (gone) return;
				hardware = value;
				const room = downloadSpace(value, live.downloads?.directory);
				const promised = jobs.filter(working).reduce((sum, job) => sum + Math.max(0, job.total_bytes - job.downloaded_bytes), 0);
				free = room === undefined ? undefined : Math.max(0, room - promised);
			})
			.catch(() => undefined)
			.finally(() => (checked = true));
		return () => (gone = true);
	});
	const memory = $derived(hardware ? hardware.memory.total_mib * 1024 ** 2 : (live.metrics?.memory?.total_bytes ?? 0));
	const drive = $derived(driveRead(hardware));
	const computer = $derived<Computer>({ memory, drive, free });

	// A card keeps what the user chose in it while the screen is open, also when the same model comes back in another list.
	const cards = new Map<string, OfferCard>();
	function cardOf(offer: Offer, was: SavedModel | null = null): OfferCard {
		let card = cards.get(offer.repo);
		if (!card) cards.set(offer.repo, (card = new OfferCard(offer, () => computer, was)));
		return card;
	}
	const queue = new CardQueue();

	// The list of files of a result is asked when its card comes near the part of the list that is in sight.
	function reach(card: OfferCard, node: HTMLElement): () => void {
		let leave: (() => void) | undefined;
		const watch = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) leave ??= queue.add(card);
				else {
					leave?.();
					leave = undefined;
				}
			},
			{ root: node.closest('.page-scroll'), rootMargin: '400px 0px' }
		);
		watch.observe(node);
		return () => {
			watch.disconnect();
			leave?.();
		};
	}

	// Searches a moment after the typing stops, and shows only the answer of the last search. A repository opens its
	// card at once; when Hugging Face does not know it, the text is searched instead.
	$effect(() => {
		const value = input;
		if (off || value.kind === 'empty' || value.kind === 'file' || (value.kind === 'search' && value.text.length < 2)) {
			++sequence;
			results = null;
			searching = false;
			searchError = '';
			return;
		}
		const id = ++sequence;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				if (value.kind === 'repo') {
					const card = await openRepo(value.repo);
					if (id !== sequence) return;
					if (card) {
						searchError = '';
						results = [card];
						opened = card.repo;
						return;
					}
				}
				const found = (await api.searchModels(value.kind === 'repo' ? value.repo : value.text)).models;
				if (id !== sequence) return;
				searchError = '';
				results = found.map((model) => cardOf(offerOfSearch(model)));
			} catch (reason) {
				if (id === sequence) searchError = errorText(describeError(reason, i18n.locale));
			} finally {
				if (id === sequence) searching = false;
			}
		}, 400);
		return () => clearTimeout(timer);
	});

	// The card of one repository, or undefined when Hugging Face does not know it. It can answer with another spelling of the name.
	async function openRepo(repo: string): Promise<OfferCard | undefined> {
		try {
			const catalog = await api.getCatalog(repo);
			const card = cardOf(offerOfSearch({ id: catalog.repo, downloads: catalog.downloads, likes: catalog.likes, pipeline_tag: catalog.pipeline_tag, tags: [] }));
			if (!card.catalog) card.take(catalog);
			return card;
		} catch (reason) {
			if (unknownRepo(reason)) return undefined;
			throw reason;
		}
	}

	// The models that were saved for later. One whose download ended after that is in the library now, so it leaves the list.
	const saved = $derived(readSaved(prefs.savedModels));
	const savedAt = $derived(new Map(saved.map((item) => [item.repo, item.at])));
	$effect(() => {
		const models = live.library?.models ?? [];
		const left = saved.filter((item) => !arrived(item, jobs, models));
		if (left.length < saved.length) void prefs.setSavedModels(left);
	});

	// The order changes when a model is saved, when the library changes and when there is more or less room. What the user chooses
	// in a card does not move the card.
	const savedSet = $derived(saved.map((item) => `${item.repo} ${item.at}`).join());
	const savedCards = $derived.by(() => {
		void savedSet;
		const items = untrack(() => saved);
		return orderSaved(items, computer, live.library?.models ?? []).map((item) => cardOf(item, item));
	});
	const known = $derived(checked && live.library && memory > 0);
	const suggested = $derived(known ? suggestionsFor(order, live.library!.models, memory, drive, new Set(savedAt.keys())).map((item) => cardOf(offerOfSuggestion(item))) : []);

	const downloading = (repo: string) => starting === repo || jobs.some((job) => working(job) && job.url.startsWith(`https://huggingface.co/${repo}/`));

	async function keep(models: readonly SavedModel[]): Promise<boolean> {
		const before = prefs.savedModels;
		if (await prefs.setSavedModels(models)) return true;
		prefs.savedModels = before;
		toast.show(i18n.t('saved.failed'), { tone: 'error' });
		return false;
	}

	async function toggleSaved(card: OfferCard) {
		const model = card.offer.name;
		const had = saved.find((item) => item.repo === card.repo);
		if (had) {
			const undo = async () => {
				if (!saved.some((item) => item.repo === had.repo)) await keep([had, ...saved]);
			};
			if (await keep(saved.filter((item) => item.repo !== card.repo))) toast.show(i18n.t('saved.removed', { model }), { undo: () => void undo() });
			return;
		}
		if (saved.length >= MOST_SAVED) return toast.show(i18n.t('saved.full', { count: MOST_SAVED }), { tone: 'error' });
		if (!(await keep([card.saved(Date.now()), ...saved]))) return;
		toast.show(i18n.t('saved.added', { model }));
		// A result that was saved before its list of files came gets its details when they are here.
		if (!card.version && (await card.load())) keepChoice(card);
	}

	// What the user chose in the card of a saved model is saved with it.
	function keepChoice(card: OfferCard) {
		const had = saved.find((item) => item.repo === card.repo);
		if (had) void keep(saved.map((item) => (item === had ? card.saved(had.at) : item)));
	}

	function open(card: OfferCard) {
		opened = opened === card.repo ? '' : card.repo;
		if (opened) void card.load();
	}

	// The addresses come from Hugging Face now. When the model needs an approval, or the file is gone, the card says so instead.
	async function download(card: OfferCard) {
		if (starting) return;
		starting = card.repo;
		const shown = card.version?.name;
		try {
			const catalog = await card.load();
			if (!catalog) return actions.error(card.problem);
			if (shown && shown !== card.version?.name) card.replaced = true;
			const files = card.addresses();
			if (!files || !card.version || card.closed || card.replaced) {
				opened = card.repo;
				return;
			}
			await actions.download(files.url, files.extra, { name: card.offer.name, bytes: card.bytes, fits: !card.version.view.why });
		} finally {
			starting = '';
		}
	}

	async function downloadLink() {
		if (input.kind === 'file' && (await actions.download(input.url))) query = '';
	}
</script>

{#snippet row(card: OfferCard, item: SavedModel | null, reached = false)}
	<OfferCardView
		{card}
		open={opened === card.repo}
		busy={downloading(card.repo)}
		savedAt={savedAt.get(card.repo)}
		place={item ? placeOf(item, computer, live.library?.models ?? []) : undefined}
		{free}
		online={!off}
		onOpen={() => open(card)}
		onSave={() => void toggleSaved(card)}
		onDownload={() => void download(card)}
		onChange={() => keepChoice(card)}
		onReach={reached ? (node) => reach(card, node) : undefined}
	/>
{/snippet}

{#if off}
	<div class="callout info off">
		<Icon name="info" />
		<div class="grow">{i18n.t('discover.off')}</div>
		<Button size="sm" onclick={() => void goto('#/settings/storage')}>{i18n.t('discover.turnOn')}</Button>
	</div>
{/if}
<div class="box">
	<TextField
		search
		placeholder={i18n.t('discover.search')}
		aria-label={i18n.t('discover.search')}
		disabled={off}
		bind:ref={field}
		bind:value={query}
		onkeydown={(event) => event.key === 'Enter' && input.kind === 'file' && void downloadLink()}
	/>
</div>

{#if input.kind === 'file' && !off}
	<div class="result link-card" data-link>
		<span class="cap-tile" aria-hidden="true"><Icon name="file" /></span>
		<div>
			<div class="mname"><bdi>{input.name}</bdi></div>
			<div class="muted small">{i18n.t('discover.linkFile')}</div>
		</div>
		<Button variant="primary" icon="download" onclick={() => void downloadLink()}>{i18n.t('discover.download')}</Button>
	</div>
{/if}

<div aria-live="polite">
	{#if searchError}
		<p class="callout err"><Icon name="alert" /><span>{searchError}</span></p>
	{:else if searching && !results}
		<p class="muted">{i18n.t('discover.searching')}</p>
	{:else if results && results.length === 0}
		<p class="muted">{i18n.t('discover.empty')}</p>
	{/if}
</div>

{#if input.kind === 'empty'}
	{#if checked && savedCards.length > 0}
		<section aria-labelledby="saved-models" data-saved>
			<h2 class="section-title" id="saved-models">{i18n.t('saved.title')}<span class="aside">{i18n.t('saved.order')}</span></h2>
			<div class="model-list">
				{#each savedCards as card (card.repo)}
					{@const item = saved.find((one) => one.repo === card.repo)}
					{#if item}{@render row(card, item)}{/if}
				{/each}
			</div>
		</section>
	{/if}
	<!-- Nothing goes to Hugging Face for these cards, and they are not offered when it is off. -->
	{#if settings && !off && suggested.length > 0}
		<section aria-labelledby="suggested-models" data-suggestions>
			<h2 class="section-title" id="suggested-models">{i18n.t('suggest.title')}</h2>
			<div class="model-list">
				{#each suggested as card (card.repo)}{@render row(card, null)}{/each}
			</div>
		</section>
	{/if}
{:else if results && results.length > 0 && input.kind !== 'file'}
	<section aria-labelledby="found-models" data-results>
		<h2 class="section-title" id="found-models">{i18n.t('discover.results')}<span class="aside">{i18n.t('discover.count', { count: results.length })}</span></h2>
		<div class="model-list">
			{#each results as card (card.repo)}{@render row(card, null, true)}{/each}
		</div>
	</section>
{/if}

<style>
	.box { margin: 16px 0 14px; max-width: 760px; }
	.box :global(.search) { width: 100%; }
	.small { font-size: 13px; margin-top: 8px; }
	.off { margin-top: 16px; align-items: center; }
	.aside { font-weight: 400; font-size: 13px; color: var(--text-2); }
	.cap-tile { width: 44px; height: 44px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); color: var(--text-2); }
	.link-card { margin-bottom: 14px; }
</style>
