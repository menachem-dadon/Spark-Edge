<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { bodyFollows } from '$lib/design-system/frame-first.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { slidingMark } from '$lib/design-system/mark.svelte';
	import { reducedMotion } from '$lib/design-system/motion';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelBadge from '$lib/design-system/components/LevelBadge.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { highlight } from '$lib/features/chat/groups';
	import { foldSearch } from '$lib/features/chat/search';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import AppearancePanel from '$lib/features/chat/AppearancePanel.svelte';
	import ChatSettingsPanel from '$lib/features/chat/ChatSettingsPanel.svelte';
	import AboutPanel from './AboutPanel.svelte';
	import EnginePanel from './EnginePanel.svelte';
	import GeneralPanel from './GeneralPanel.svelte';
	import KeysPanel from './KeysPanel.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import StoragePanel from './StoragePanel.svelte';
	import { settingPanels, type SettingsPanel, type SettingsTopic } from './panels';
	import type { SettingEntry } from './setting-index';
	import VoicePanel from './VoicePanel.svelte';

	interface Props {
		panel: SettingsPanel;
	}

	let { panel }: Props = $props();
	const i18n = useI18n();
	const level = useLevel();
	const prefs = usePreferences();
	const shell = useShell();
	const toast = useToast();
	let query = $state('');
	let nav = $state<HTMLElement | null>(null);
	let topics = $state<HTMLElement | null>(null);
	// In a narrow window the topics are a row that scrolls: the sides that hide some of them.
	let hidden = $state({ start: false, end: false });
	let content = $state<HTMLElement | null>(null);
	const rest = bodyFollows();

	slidingMark(() => topics, () => panel, '.snav-item[aria-current]');
	const icons: Record<SettingsPanel, IconName> = {
		general: 'settings',
		appearance: 'palette',
		chat: 'chat',
		voice: 'mic',
		storage: 'folder',
		engine: 'cpu',
		privacy: 'shield',
		keys: 'keyboard',
		about: 'info'
	};
	let index = $state.raw<typeof import('./setting-index') | null>(null);
	$effect(() => {
		if (query.trim() && !index) void import('./setting-index').then((module) => (index = module));
	});
	const found = $derived(index?.findSettings(query, i18n.locale) ?? []);
	const shown = $derived(settingPanels.map((topic) => ({ topic, settings: found.filter((entry) => entry.panel === topic.id) })).filter(({ topic, settings }) => settings.length > 0 || matches(topic)));
	const current = $derived(settingPanels.find((item) => item.id === panel) ?? settingPanels[1]);

	// Another topic starts at its top (wave UI-8.2, note 22).
	$effect(() => {
		void panel;
		untrack(() => content?.scrollTo({ top: 0 }));
	});

	function lookAround() {
		if (!topics) return;
		const at = Math.abs(topics.scrollLeft);
		hidden = { start: at > 1, end: at + topics.clientWidth < topics.scrollWidth - 1 };
	}
	// The chosen topic comes into the row, with a part of the one beside it.
	const BESIDE = 44;
	function showChosen(behavior: ScrollBehavior) {
		const chosen = topics?.querySelector('.snav-item[aria-current]')?.getBoundingClientRect();
		if (!topics || !chosen) return;
		const row = topics.getBoundingClientRect();
		const left = Math.min(0, chosen.left - row.left - BESIDE) || Math.max(0, chosen.right - row.right + BESIDE);
		if (left) topics.scrollBy({ left, behavior });
	}
	let shownOnce = false;
	$effect(() => {
		void panel;
		untrack(() => showChosen(shownOnce && !reducedMotion() ? 'smooth' : 'instant'));
		shownOnce = true;
	});
	$effect(() => {
		if (!topics) return;
		const watch = new ResizeObserver(() => {
			showChosen('instant');
			lookAround();
		});
		watch.observe(topics);
		return () => watch.disconnect();
	});

	function matches({ id, label, keywords }: SettingsTopic): boolean {
		const needle = foldSearch(query.trim());
		return !needle || [label, ...keywords].some((key) => foldSearch(i18n.t(key)).includes(needle)) || id.includes(needle);
	}

	// A setting that a search found, here or in the search window: its topic is open, so the screen goes to it and marks it.
	$effect(() => {
		const entry = shell.setting;
		if (entry && entry.panel === current?.id) untrack(() => void reveal(entry));
	});

	function open(entry: SettingEntry) {
		shell.setting = entry;
		void goto(`#/settings/${entry.panel}`);
	}

	function rowOf(entry: SettingEntry): HTMLElement | undefined {
		const group = i18n.t(entry.group);
		const sections = [...(content?.querySelectorAll<HTMLElement>('section') ?? [])].filter((section) => section.querySelector('h3')?.textContent?.trim().startsWith(group));
		const names = sections.flatMap((section) => [...section.querySelectorAll<HTMLElement>('.srow-title > :first-child, .krow > :first-child')]);
		return names.find((name) => name.textContent?.trim() === i18n.t(entry.title))?.closest<HTMLElement>('.srow, .krow') ?? undefined;
	}

	async function reveal(entry: SettingEntry) {
		shell.setting = null;
		if (!level.atLeast(entry.min)) {
			const { min } = entry;
			const name = i18n.t(min === 'developer' ? 'level.developer' : 'level.advanced');
			toast.show(i18n.t('settings.higherLevel', { name: i18n.t(entry.title), level: name }), {
				action: {
					label: i18n.t('settings.showLevel'),
					run: () => void prefs.setLevel(min).then((saved) => (saved ? open(entry) : toast.show(i18n.t('general.levelSaveFailed'), { tone: 'error' })))
				}
			});
			return;
		}
		// Some rows wait for an answer of the manager.
		let row: HTMLElement | undefined;
		for (let wait = 0; wait < 10 && !row; wait++) {
			await (wait ? new Promise((next) => setTimeout(next, 100)) : tick());
			row = rowOf(entry);
		}
		if (!row) {
			toast.show(i18n.t('settings.notNow', { name: i18n.t(entry.title) }));
			return;
		}
		row.scrollIntoView({ block: 'center' });
		row.classList.add('pointed');
		setTimeout(() => row.classList.remove('pointed'), 2600);
		// The setting itself, and not the "?" or the arrow back beside it.
		[...row.querySelectorAll<HTMLElement>('input:not([disabled]), select, textarea, button:not([disabled]), a[href]')].find((part) => !part.closest('.ask, .srow-marks'))?.focus({ preventScroll: true });
	}

	// The arrows move between the field and what it found, and Enter in the field opens the first setting.
	function searchKeys(event: KeyboardEvent) {
		if (!query.trim() || event.isComposing) return;
		const rows = [...(nav?.querySelectorAll<HTMLElement>('.search input, .snav-item, .snav-hit') ?? [])];
		const at = rows.indexOf(document.activeElement as HTMLElement);
		if (event.key === 'ArrowDown') rows[Math.min(rows.length - 1, at + 1)]?.focus();
		else if (event.key === 'ArrowUp') rows[Math.max(0, at - 1)]?.focus();
		else if (event.key === 'Enter' && at === 0) (nav?.querySelector<HTMLElement>('.snav-hit') ?? nav?.querySelector<HTMLElement>('.snav-item'))?.click();
		else if (event.key === 'Escape') {
			query = '';
			rows[0]?.focus();
		} else return;
		event.preventDefault();
	}
</script>

<div class="settings">
	<!-- The keys work on the field, the topics and the settings inside. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<nav class={['snav', query.trim() && 'searching']} aria-label={i18n.t('settings.topics')} bind:this={nav} onkeydown={searchKeys}>
		<h1 class="page-title">{i18n.t('screen.settings')}</h1>
		<TextField search placeholder={i18n.t('settings.search')} aria-label={i18n.t('settings.search')} bind:value={query} />
		<div class={['topics', hidden.start && 'more-start', hidden.end && 'more-end']} bind:this={topics} onscroll={lookAround}>
			{#each shown as { topic, settings } (topic.id)}
				<a class="snav-item" href="#/settings/{topic.id}" aria-current={topic.id === current?.id ? 'page' : undefined}><Icon name={icons[topic.id]} />{i18n.t(topic.label)}</a>
				{#each settings as entry (entry.title)}
					<button class="snav-hit" onclick={() => open(entry)}>
						<span>{#each highlight(i18n.t(entry.title), query) as part, at (at)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
						{#if entry.min !== 'basic' && !level.atLeast(entry.min)}<LevelBadge level={entry.min} />{/if}
					</button>
				{/each}
			{/each}
		</div>
		<div class="sr-only" role="status">{query.trim() && index ? i18n.t('settings.found', { count: found.length }) : ''}</div>
		{#if shown.length === 0}<p class="muted none">{i18n.t('settings.noResults')}</p>{/if}
	</nav>
	<!-- tabindex: the keyboard can scroll a topic with no controls in it (Keyboard, Voice). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="spanel" role="region" aria-label={i18n.t('settings.content')} tabindex="0" bind:this={content}>
		{#if !rest.here}
			<!-- The frame shows first. -->
		{:else if current?.id === 'general'}
			<GeneralPanel />
		{:else if current?.id === 'storage'}
			<StoragePanel />
		{:else if current?.id === 'chat'}
			<ChatSettingsPanel />
		{:else if current?.id === 'appearance'}
			<AppearancePanel />
		{:else if current?.id === 'privacy'}
			<PrivacyPanel />
		{:else if current?.id === 'voice'}
			<VoicePanel />
		{:else if current?.id === 'engine'}
			<EnginePanel />
		{:else if current?.id === 'keys'}
			<KeysPanel />
		{:else if current?.id === 'about'}
			<AboutPanel />
		{/if}
	</div>
</div>

<style>
	.settings { display: grid; grid-template-columns: 248px minmax(0, 1fr); height: 100%; }
	.snav { padding: 28px 12px; border-inline-end: 1px solid var(--border); overflow: auto; scrollbar-gutter: stable; }
	.snav .page-title { margin: 0 10px 18px; }
	.snav :global(.search) { display: block; margin: 0 4px 12px; }
	.snav-item { position: relative; display: flex; align-items: center; gap: 10px; width: 100%; height: var(--h-l); padding-inline: 12px; border-radius: var(--r-s); font-size: 14px; color: var(--text); text-align: start; text-decoration: none; transition: background var(--m-fast); }
	.snav-item:hover { background: var(--fill-hover); }
	.snav-item :global(svg.i) { color: var(--text-2); }
	.snav-item[aria-current="page"] { background: var(--fill); font-weight: 600; }
	.snav-item[aria-current="page"] :global(svg.i) { color: var(--accent); }
	.snav-item[aria-current="page"]::before { content: ""; position: absolute; inset-inline-start: 0; top: 50%; width: 3px; height: 16px; translate: 0 -50%; border-radius: 3px; background: var(--accent); }
	.none { font-size: 13px; margin: 8px 12px; }
	/* The settings that the search found, under their topic. */
	.snav-hit { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 32px; padding-block: 5px; padding-inline: 40px 10px; border-radius: var(--r-s); font-size: 13px; line-height: 1.45; color: var(--text-2); text-align: start; }
	.snav-hit:hover, .snav-hit:focus-visible { background: var(--fill-hover); color: var(--text); }
	.snav-hit :global(.badge-lvl) { flex: none; }
	mark { background: var(--accent-soft); color: var(--text); border-radius: 3px; padding-inline: 1px; }
	.spanel :global(.pointed) { background: var(--accent-soft); box-shadow: inset 0 0 0 1.5px var(--accent); border-radius: var(--r-s); }
	.spanel :global(.srow), .spanel :global(.krow) { transition: background var(--m-panel) var(--ease), box-shadow var(--m-panel) var(--ease); }
	/* The topic keeps the room of its scroll bar, so its heading stays in place in every topic (wave UI-8.2). The heading
	   stays at the top while the settings scroll under it. */
	.spanel { overflow: auto; scrollbar-gutter: stable; }
	.spanel:focus-visible { outline-offset: -2px; border-radius: 0; }
	.spanel :global(.spanel-inner) { max-width: 1000px; padding: 0 32px 56px; }
	.spanel :global(.spanel-head) { position: sticky; top: 0; z-index: 2; margin-inline: -32px; padding-block: 28px 4px; padding-inline: 32px; background: var(--layer); }
	.spanel :global(.spanel-head h2) { font: 600 var(--fs-heading)/1.3 var(--font-display); margin: 0 0 4px; }
	/* A narrow window (200% zoom): the topics become a row above the panel. */
	@media (max-width: 999px) {
		.settings { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
		.snav { display: flex; align-items: center; gap: 4px; padding: 12px 16px; border-inline-end: 0; border-block-end: 1px solid var(--border); overflow: hidden; scrollbar-gutter: auto; }
		/* The row of topics scrolls by itself, and fades at a side that has more of them. */
		.topics { --side: 90deg; --start: 0px; --end: 0px; flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; padding-block: 2px; overflow-x: auto; scrollbar-width: none; mask-image: linear-gradient(var(--side), transparent, #000 var(--start), #000 calc(100% - var(--end)), transparent); }
		.topics:dir(rtl) { --side: -90deg; }
		.more-start { --start: 32px; }
		.more-end { --end: 32px; }
		.snav .page-title { flex: none; margin-block: 0; margin-inline: 4px 12px; }
		.snav-item { width: auto; height: var(--h-m); padding-inline: 10px; flex: none; white-space: nowrap; }
		.snav :global(.search) { display: block; flex: none; width: 200px; margin: 0 4px; }
		.searching { flex-wrap: wrap; max-height: 45vh; overflow-y: auto; }
		.searching .topics { flex: 1 0 100%; flex-wrap: wrap; mask-image: none; }
		.snav-hit { width: auto; padding-inline: 10px; }
		.spanel :global(.spanel-inner) { padding: 0 20px 40px; }
		.spanel :global(.spanel-head) { margin-inline: -20px; padding-block-start: 20px; padding-inline: 20px; }
	}
</style>
