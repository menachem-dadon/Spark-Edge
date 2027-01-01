<script lang="ts">
	import { goto } from '$app/navigation';
	import { describeError, errorText } from '$lib/api/errors';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { tip } from '$lib/design-system/tip';
	import { formatBytes, formatNumber } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { fitIcon, fitText, memoryWords } from './fit-words';
	import { formatParams } from './model-info';
	import { daysSince, qualityOf, type SavedPlace } from './offers';
	import type { OfferCard, PartKind, VersionView } from './offers.svelte';
	import ParamTags from './ParamTags.svelte';
	import { contextLabel } from './profile';
	import { vendorOfRepo } from './vendors';

	// One model that can be downloaded. Closed, the card has what is needed to decide: what the model can do, how it works on this
	// computer, the files that can come with it, and the whole size in the button. "All versions" opens a table under it.
	interface Props {
		card: OfferCard;
		open: boolean;
		// It is on its way to this computer.
		busy: boolean;
		// When it was saved for later, and why it is in its place in the list. Outside the list of the saved models there is no place.
		savedAt?: number;
		place?: SavedPlace;
		// The room on the drive, when it is known.
		free?: number;
		// Hugging Face is on.
		online: boolean;
		onOpen: () => void;
		onSave: () => void;
		onDownload: () => void;
		// The user chose something in the card.
		onChange: () => void;
		onReach?: (node: HTMLElement) => (() => void) | void;
	}

	let { card, open, busy, savedAt, place, free, online, onOpen, onSave, onDownload, onChange, onReach }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	const compact = new Intl.NumberFormat('en-US', { notation: 'compact' });
	let heavyOpen = $state(false);

	const offer = $derived(card.offer);
	const version = $derived(card.version);
	const size = (bytes: number) => formatBytes(i18n.locale, bytes);
	const total = $derived(size(card.bytes));
	// Room on the drive does not help a model that this computer cannot run.
	const missing = $derived(free === undefined || version?.view.why ? 0 : Math.max(0, card.bytes - free));
	const good = $derived(card.versions.filter((item) => !item.view.why));
	const heavy = $derived(card.versions.filter((item) => item.view.why));
	// The versions that do not fit stay folded, unless there is nothing else or one of them is chosen.
	const shown = $derived(heavyOpen || good.length === 0 || version?.view.why ? [...card.versions] : good);
	const caps = $derived(
		(
			[
				[offer.vision.length > 0, 'vision', 'eye', 'model.capVision'],
				[offer.audio, 'audio', 'mic', 'model.capAudio'],
				[offer.tools, 'tools', 'tool', 'model.capTools'],
				[offer.reasoning, 'reasoning', 'brain', 'model.capReasoning'],
				[offer.mtp.length > 0, 'mtp', 'bolt', 'model.tagMtp']
			] as [boolean, string, IconName, MessageKey][]
		).filter(([has]) => has)
	);
	const parts: { kind: PartKind; icon: IconName; label: MessageKey; hint: MessageKey; file: MessageKey }[] = [
		{ kind: 'vision', icon: 'eye', label: 'discover.vision', hint: 'discover.visionHint', file: 'discover.visionFile' },
		{ kind: 'mtp', icon: 'bolt', label: 'discover.mtp', hint: 'discover.mtpHint', file: 'discover.mtpFile' }
	];
	const speedOf = (item: VersionView) => (item.speed && !item.view.why ? i18n.t('model.speedAbout', { speed: formatNumber(i18n.locale, item.speed >= 10 ? Math.round(item.speed) : item.speed) }) : '');
	const codeOf = (item: { quant: string; name: string }) => item.quant || item.name;
	const when = $derived.by(() => {
		if (!savedAt) return '';
		const days = daysSince(savedAt);
		return days === 0 ? i18n.t('saved.today') : days === 1 ? i18n.t('saved.yesterday') : i18n.t('saved.days', { count: days });
	});

	function change(run: () => void) {
		run();
		onChange();
	}
</script>

{#snippet fitTag(item: VersionView)}<span class={['fit-tag', item.view.fit]}><Icon name={fitIcon[item.view.fit]} />{i18n.t(fitText[item.view.fit])}</span>{/snippet}

{#snippet downloadButton(away = false)}
	<Button variant="primary" icon="download" class={['download', away && 'away']} disabled={busy || card.closed || !online || (Boolean(card.catalog) && !version)} aria-label={busy ? i18n.t('discover.busyFor', { model: offer.name }) : version ? i18n.t('discover.downloadFor', { model: offer.name, size: total }) : undefined} onclick={onDownload}>
		{busy ? i18n.t('discover.busy') : version ? i18n.t('discover.downloadSize', { size: total }) : i18n.t('discover.download')}
	</Button>
{/snippet}

<div class={['result', open && 'opened']} data-repo={offer.repo} data-place={place?.reason} {@attach (node) => onReach?.(node)}>
	<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOfRepo(offer.repo)} /></span>
	<div class="body">
		<div class="mname"><bdi>{offer.name}</bdi>{#if offer.owner}<span class="owner">{i18n.t('discover.by', { owner: offer.owner })}</span>{/if}</div>
		<div class="mtags">
			<ParamTags params={{ moe: offer.moe, total: offer.params ? formatParams(offer.params) : undefined, active: offer.moe && offer.active ? formatParams(offer.active) : undefined, ple: offer.ple ? formatParams(offer.ple) : undefined }} />
			{#if offer.context}<span class="tag">{i18n.t('model.ctxTag', { ctx: contextLabel(offer.context) })}</span>{/if}
			{#if offer.downloads}<span class="tag">{i18n.t('discover.downloads', { count: compact.format(offer.downloads) })}</span>{/if}
			{#if card.catalog?.gated}<span class="tag gated" {...tip(i18n.t('discover.gatedHint'))}><Icon name="lock" />{i18n.t('discover.gated')}</span>{/if}
			{#each caps as [, kind, icon, label] (kind)}<span class={['cap', kind]} role="img" aria-label={i18n.t(label)} data-tip={i18n.t(label)}><Icon name={icon} /></span>{/each}
		</div>
		{#if version}
			<div class="works">
				{@render fitTag(version)}
				{#if version.view.why}<span>{memoryWords(version.view, i18n.locale, i18n.t)}</span>{:else if speedOf(version)}<span>{speedOf(version)}</span>{/if}
				<span class="which">{i18n.t(version.best ? 'discover.versionBest' : 'discover.versionChosen', { quant: codeOf(version) })}</span>
			</div>
		{/if}
		{#if place || missing > 0}
			<div class="works" data-why>
				{#if place?.reason === 'here' && place.twin}<span class="pill pill-info">{i18n.t('saved.here', { model: place.twin.display_name })}</span>
				{:else if missing > 0}<span class="pill pill-warn">{i18n.t('discover.lacksRoom', { size: size(missing) })}</span><a class="link" href="#/settings/storage">{i18n.t('saved.makeRoom')}</a>
				{:else if place?.reason === 'now' && version && free !== undefined}<span class="pill pill-live">{i18n.t('saved.now')}</span>{/if}
				{#if place}<span>{when}</span>{/if}
			</div>
		{/if}
		{#if card.closed}
			<div class="callout warn access" data-access={card.catalog?.access}>
				<Icon name="lock" />
				<div class="grow">{i18n.t(card.catalog?.access === 'account' ? 'access.account' : 'access.terms')}</div>
				<div class="access-actions">
					<Button size="sm" href={card.catalog?.model_card_url}>{i18n.t('access.page')}</Button>
					{#if card.catalog?.access === 'account'}<Button size="sm" onclick={() => void goto('#/settings/storage')}>{i18n.t('access.connect')}</Button>{/if}
				</div>
			</div>
		{/if}
		{#if offer.vision.length + offer.mtp.length > 0}
			<div class="parts">
				{#each parts as item (item.kind)}
					{#if offer[item.kind].length > 0}
						{@const on = card.uses(item.kind)}
						{@const file = card.part(item.kind)!}
						<div class={['part', item.kind, on && 'on']} data-part={item.kind}>
							<span class="turn">
								<Switch small id="{uid}-{item.kind}" checked={on} {...tip(i18n.t(item.hint))} onchange={(event) => change(() => card.use(item.kind, event.currentTarget.checked))} />
								<label for="{uid}-{item.kind}" data-tip={i18n.t(item.hint)}><Icon name={item.icon} />{i18n.t(item.label)}</label>
							</span>
							{#if on}
								{#if offer[item.kind].length > 1}
									<Select aria-label={i18n.t(item.file)} value={file.name} options={offer[item.kind].map((one) => ({ value: one.name, label: `${codeOf(one)} \u00b7 ${size(one.size_bytes)}` }))} onchange={(name) => change(() => card.chooseFile(item.kind, name))} />
								{:else}<span class="only"><bdi>{[file.quant, size(file.size_bytes)].filter(Boolean).join(' \u00b7 ')}</bdi></span>{/if}
							{/if}
						</div>
					{/if}
				{/each}
			</div>
		{/if}
		{#if card.problem && !card.catalog}
			<div class="small muted trouble">{i18n.t('discover.filesFailed', { error: errorText(describeError(card.problem, i18n.locale)) })}<Button size="sm" onclick={() => void card.load()}>{i18n.t('discover.again')}</Button></div>
		{:else if card.catalog && offer.files.length === 0}
			<div class="small muted">{i18n.t('discover.noFiles')}</div>
		{:else if !version}
			<div class="small muted">{i18n.t('discover.loadingFiles')}</div>
		{/if}
	</div>
	<div class="go">
		<IconButton icon="bookmark" class={['save-btn', savedAt !== undefined && 'on']} label={i18n.t('saved.add', { model: offer.name })} tip={i18n.t(savedAt !== undefined ? 'saved.removeTip' : 'saved.addTip')} pressed={savedAt !== undefined} onclick={onSave} />
		<div class="buttons">
			<!-- With the versions open it waits at their end. Its place stays, so the button under it does not move. -->
			{@render downloadButton(open)}
			{#if !card.catalog || offer.files.length > 0}
				<Button variant="ghost" size="sm" class="versions" aria-expanded={open} aria-controls="{uid}-versions" aria-label={open ? undefined : i18n.t('discover.versionsFor', { model: offer.name })} onclick={onOpen}>{i18n.t(open ? 'discover.versionsClose' : 'discover.versions')}<Icon name="down" /></Button>
			{/if}
		</div>
	</div>
	{#if open}
		<div class="more" id="{uid}-versions">
			{#if card.catalog && version}
				{#if card.replaced}<p class="small muted">{i18n.t('discover.replaced')}</p>{/if}
				<table class="versions-table">
					<thead><tr><th><span class="sr-only">{i18n.t('discover.versions')}</span></th><th>{i18n.t('discover.colQuality')}</th><th>{i18n.t('discover.colVersion')}</th><th>{i18n.t('discover.colSize')}</th><th>{i18n.t('discover.colFit')}</th><th class="wide">{i18n.t('discover.colSpeed')}</th></tr></thead>
					<tbody>
						{#each shown as item (item.name)}
							{@const words = i18n.t(qualityOf(item.quant) ?? 'quality.other')}
							<!-- The whole row is a target for the mouse. The keyboard and a screen reader use its radio button. -->
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
							<tr class={[item.name === version.name && 'on']} data-version={codeOf(item)} onclick={() => item.name !== version.name && change(() => card.choose(item.name))}>
								<td><input type="radio" name="{uid}-version" checked={item.name === version.name} aria-label="{words}, {codeOf(item)}, {size(item.size_bytes)}" onchange={() => change(() => card.choose(item.name))} /></td>
								<td><span class="quality">{words}</span>{#if item.best}<span class="pill pill-live">{i18n.t('discover.recommended')}</span>{/if}</td>
								<td><bdi class="code">{codeOf(item)}</bdi>{#if item.parts}<span class="muted">{'\u00a0\u00b7 '}{i18n.t('discover.parts', { count: item.parts })}</span>{/if}</td>
								<td><bdi>{size(item.size_bytes)}</bdi></td>
								<td>{@render fitTag(item)}</td>
								<td class="wide muted">{item.view.why ? memoryWords(item.view, i18n.locale, i18n.t) : speedOf(item)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if heavy.length > 0 && shown.length === good.length}
					<Button variant="ghost" size="sm" class="heavy" onclick={() => (heavyOpen = true)}><Icon name="down" />{i18n.t('discover.heavy', { count: heavy.length })}</Button>
				{/if}
				<div class="sum">
					<span class="muted">{free === undefined ? i18n.t('discover.total', { size: total }) : i18n.t('discover.totalFree', { size: total, free: size(free) })}</span>
					{@render downloadButton()}
				</div>
			{:else if card.loading}
				<p class="small muted" role="status">{i18n.t('discover.loadingFiles')}</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.body { min-width: 0; display: grid; gap: 7px; align-content: start; }
	.mname { flex-wrap: wrap; column-gap: 8px; row-gap: 0; }
	.owner { font-weight: 400; font-size: 13px; color: var(--text-2); }
	/* As high as the signs of the abilities, which come after the words. */
	.mtags { margin-top: 0; align-items: center; min-height: 22px; }
	.mtags .cap { width: 24px; height: 22px; }
	.mtags .cap :global(svg.i) { width: 14px; height: 14px; }
	.gated { display: inline-flex; align-items: center; gap: 4px; color: var(--warning); }
	.gated :global(svg.i) { width: 13px; height: 13px; }
	.works { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-size: 13px; color: var(--text-2); }
	.link { color: var(--accent); text-underline-offset: 2px; }
	.small { font-size: 13px; }
	.trouble { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
	.access { align-items: center; flex-wrap: wrap; }
	.access-actions { display: flex; gap: 6px; flex-wrap: wrap; }

	/* What can come with the model: a switch, and beside it the version of its file. No frame, as the list has one already. */
	.parts { display: flex; flex-wrap: wrap; gap: 8px; }
	.part { display: inline-flex; align-items: center; height: 34px; border-radius: var(--r-s); background: var(--inner); font-size: 13px; color: var(--text-2); }
	.part.on { color: var(--text); }
	.turn { display: inline-flex; align-items: center; height: 100%; padding-inline-start: 8px; }
	.turn label { display: inline-flex; align-items: center; gap: 6px; height: 100%; padding-inline: 8px 10px; cursor: pointer; }
	.turn label :global(svg.i) { width: 15px; height: 15px; }
	.vision.on label :global(svg.i) { color: var(--success); }
	.mtp.on label :global(svg.i) { color: var(--rose); }
	.part :global(.select), .only { border-inline-start: 1px solid var(--border); }
	.part :global(.select .field) { height: 34px; min-width: 0; border: 0; border-radius: 0; background: none; font-size: 13px; }
	.only { padding-inline: 10px; line-height: 34px; }

	.go { display: flex; align-items: center; gap: 8px; }
	.go :global(.save-btn.on) { color: var(--accent); }
	.go :global(.save-btn.on svg.i) { fill: currentColor; }
	/* As wide in every card, so the bookmarks stand under each other. The English words are longer. */
	.buttons { --wide: 150px; display: grid; gap: 4px; justify-items: center; min-width: var(--wide); }
	.buttons:lang(en) { --wide: 178px; }
	.buttons :global(.download) { min-width: var(--wide); }
	.buttons :global(.away) { visibility: hidden; }
	.buttons :global(.versions) { min-width: var(--wide); }
	.buttons :global(.versions svg.i) { width: 14px; height: 14px; transition: rotate var(--m-fast); }
	.opened .buttons :global(.versions svg.i) { rotate: 180deg; }

	.more { grid-column: 2 / -1; min-width: 0; }
	.versions-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
	th { padding: 6px 10px; border-bottom: 1px solid var(--line-soft); font-size: 12px; font-weight: 500; color: var(--text-2); text-align: start; }
	td { height: 38px; padding: 2px 10px; border-bottom: 1px solid var(--line-soft); }
	:is(th, td):first-child { width: 36px; }
	tbody tr { cursor: pointer; }
	tbody tr:hover { background: var(--fill); }
	tbody tr.on { background: var(--accent-soft); }
	/* A round sister of the check box (screens.css): one version of the file is chosen. */
	td input { appearance: none; display: grid; place-items: center; width: 18px; height: 18px; margin: 0; scroll-margin-block: 64px; border: 1.5px solid var(--control-border); border-radius: 50%; --corner: round; background: var(--surface); cursor: pointer; transition: background var(--m-fast) var(--ease), border-color var(--m-fast) var(--ease); }
	td input::before { content: ''; width: 8px; height: 8px; border-radius: 50%; --corner: round; background: var(--on-accent); scale: 0; transition: scale var(--m-fast) var(--ease); }
	td input:hover { border-color: var(--accent); }
	td input:checked { background: var(--accent); border-color: var(--accent); }
	td input:checked::before { scale: 1; }
	@media (forced-colors: active) {
		td input { border-color: ButtonText; }
		td input:checked { forced-color-adjust: none; background: Highlight; border-color: Highlight; }
		td input::before { background: HighlightText; }
	}
	.quality { font-weight: 600; }
	.quality + .pill { margin-inline-start: 8px; }
	.code { font: 12px var(--font-mono); color: var(--text-2); }
	.more :global(.heavy) { margin-top: 6px; }
	.more :global(.heavy svg.i) { width: 14px; height: 14px; }
	/* The button stays in sight along a table of many versions. */
	.sum { position: sticky; bottom: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px 14px; margin-top: 6px; padding-block: 10px 4px; background: var(--surface); font-size: 13px; }

	/* A narrow window (200% zoom): the buttons go under the text, and the table keeps what is needed to choose. */
	@media (max-width: 899px) {
		.result { grid-template-columns: 44px minmax(0, 1fr); }
		.go { grid-column: 2; justify-content: space-between; }
		.buttons { display: flex; flex-direction: row-reverse; }
		.more { grid-column: 1 / -1; }
		.wide { display: none; }
		td, th { padding-inline: 6px; }
	}
</style>
