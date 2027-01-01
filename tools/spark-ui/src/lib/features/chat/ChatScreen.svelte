<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { afterNavigate, goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import PanelEdge from '$lib/design-system/components/PanelEdge.svelte';
	import { dim, drawAhead, glide, holdPlace, springs, takePlace, yieldPlace, type Spring } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type ProjectScreen from '$lib/features/projects/ProjectScreen.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { usePreferences, type PanelSize } from '$lib/state/preferences.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import ChatHead from './ChatHead.svelte';
	import { useChat } from './chat.svelte';
	import Composer from './Composer.svelte';
	import ConversationList from './ConversationList.svelte';
	import { composerField, copyDone, focusComposer, focusFind, focusListToggle, pressDone, typesToComposer } from './focus';
	import Inspector from './Inspector.svelte';
	import MessageList from './MessageList.svelte';
	import { useModelAbilities } from './model-abilities.svelte';
	import NewChat from './NewChat.svelte';
	import NewIdeas from './NewIdeas.svelte';
	import { LIST, panelWidths, SETTINGS, sideWidths } from './panel-size';
	import { chatPlaces, type ChatPlace } from './places';
	import type { Attachment } from './types';
	import { textOf, turnsOf } from './turns';

	// The chat screen (3.x): the list of conversations, the open conversation or a new one, and its settings.
	interface Props {
		id?: string;
		// The project whose screen is open instead of a conversation.
		project?: string;
		// The prompt library or the recycle bin, when one of them is open instead.
		place?: ChatPlace | null;
	}

	let { id = '', project = '', place = null }: Props = $props();
	const chat = useChat();
	const projects = useProjects();
	const opened = $derived(projects.find(project));
	const projectWait = waits(() => project !== '' && !opened && !projects.error);
	let projectScreen = $state<ReturnType<typeof ProjectScreen> | null>(null);
	const live = useLive();
	const prefs = usePreferences();
	const shell = useShell();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	let composer = $state<ReturnType<typeof Composer> | null>(null);
	let dragging = $state(0);
	let attachments = $state<readonly Attachment[]>([]);
	// The conversation whose name is edited: in its row of the list, or in the head when the list does not show the row.
	let renaming = $state.raw<{ id: string; inList: boolean } | null>(null);
	const rename = (target: string) => (renaming = { id: target, inList: listShown && document.querySelector(`.conv-list [data-conv="${CSS.escape(target)}"]`) !== null });
	const renamed = () => (renaming = null);
	// The end of the head belongs to the prompt library and the recycle bin while one of them is open.
	let headEnd = $state<HTMLElement | null>(null);

	const settings = $derived(chat.settings);
	const comparison = $derived(project || place ? null : chat.compare.open);
	// The last conversation of the address that arrived from the manager, or that could not be read. While another one is on its way,
	// nothing shows in its place. One that arrived and is not there was deleted in another window.
	let arrived = $state('');
	// Nothing was written yet: the message box stands in the middle of the screen with a few ideas under it, and goes down with the
	// first message. A low window has no room for that.
	const fresh = $derived(!place && !comparison && !chat.current && !project && (!id || arrived === id));
	const low = new MediaQuery('max-height: 560px');
	const centered = $derived(fresh && !low.current);
	const abilities = useModelAbilities(chat, live);
	const info = $derived(abilities.info);

	// An artifact or an attached file takes the place of the settings of the conversation, which come back when it closes. Opening
	// them closes it.
	const artifact = $derived(chat.artifacts.shown);
	const file = $derived(chat.openFile);
	const beside = $derived(artifact !== null || file !== null);
	let settingsWere = false;

	// The two sides open as the user left them, also after another screen or a new start.
	// Where the list or the settings cover the conversation, they start closed.
	const narrow = new MediaQuery('max-width: 999px');
	// Up to this width the settings of the conversation lie over it, as in the prototype.
	const covering = new MediaQuery('max-width: 1180px');
	$effect.pre(() => {
		const open = prefs.listOpen && !narrow.current;
		untrack(() => (chat.listOpen = open));
	});
	$effect.pre(() => {
		const open = prefs.inspectorOpen && !covering.current;
		untrack(() => {
			// An artifact or a file has their place now: they come back when it closes.
			if (beside) settingsWere = open;
			else chat.inspectorOpen = open;
		});
	});
	$effect.pre(() => {
		if (narrow.current) untrack(() => (chat.inspectorOpen = false));
	});

	let besideWas = false;
	$effect.pre(() => {
		const open = beside;
		const settingsOpen = chat.inspectorOpen;
		untrack(() => {
			if (open && !besideWas) {
				settingsWere = settingsOpen && !covering.current;
				chat.inspectorOpen = false;
			} else if (open && settingsOpen) {
				closeBeside();
			} else if (!open && besideWas && settingsWere && !covering.current) {
				chat.inspectorOpen = true;
			}
			besideWas = open;
		});
	});
	$effect(() => {
		void id;
		void project;
		void place;
		untrack(closeBeside);
	});
	// Only one of them shows. The focus goes back to the button of the file when its panel closes.
	let opener: Element | null = null;
	$effect.pre(() => {
		if (!file) return;
		untrack(() => {
			if (!document.activeElement?.closest('.side-panel')) opener = document.activeElement;
			chat.artifacts.close();
		});
	});
	$effect(() => {
		if (artifact) untrack(() => (chat.openFile = null));
	});

	function closeBeside() {
		chat.artifacts.close();
		chat.openFile = null;
	}

	async function closeFile() {
		chat.openFile = null;
		await tick();
		if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
		else focusComposer();
	}

	// Only a choice in a wide window is kept: over the conversation the list opens for a moment.
	function toggleList() {
		// Beside an artifact or a file, a window that is not wide has no room for the list.
		if (beside && covering.current) {
			closeBeside();
			chat.listOpen = true;
			return;
		}
		chat.listOpen = !chat.listOpen;
		if (!narrow.current) void prefs.setListOpen(chat.listOpen);
	}

	function toggleSettings() {
		chat.inspectorOpen = !chat.inspectorOpen;
		if (!covering.current) void prefs.setInspectorOpen(chat.inspectorOpen);
	}

	// The list, answers to resume and the import from the old UI, once the preferences (with the import flag) arrived.
	$effect(() => {
		if (live.ui) void chat.start();
	});

	// The conversation of the address, or a new one. Only the address moves it: a new conversation gets its
	// address after its first message is sent.
	let address = '';
	$effect(() => {
		const wanted = id;
		const inside = project;
		const away = place !== null;
		// The way back from another screen asks again, as that screen may have opened another conversation.
		if (scope.away) return void (address = '');
		untrack(() => {
			if (narrow.current) chat.listOpen = false;
			// The library and the bin leave the conversation behind them as it is, and so does the way back from them.
			if (away) return;
			const back = address === `${inside}/${wanted}`;
			address = `${inside}/${wanted}`;
			if (inside) {
				if (!back) chat.startIn(inside);
				return;
			}
			if (!wanted) {
				if (!back) chat.close();
				return;
			}
			if (chat.current?.id !== wanted) openAddress(wanted);
			else arrived = wanted;
		});
	});

	// The project of the address was deleted, here or in another window.
	$effect(() => {
		if (!project || opened || !projects.loaded) return;
		untrack(() => {
			toast.show(i18n.t('project.notFound'), { tone: 'error' });
			chat.startNew();
			void goto('#/chat', { replaceState: true });
		});
	});

	// The message box takes the focus when the screen opens, in a new conversation and in another one (8.3.7). The router
	// puts the focus on the page after each move, so this runs after it. A result of the search window starts in its bar.
	const finding = $derived(!comparison && chat.find.query !== '' && chat.find.conversation === id);
	afterNavigate(() => {
		if (scope.away) return;
		if (!finding) focusComposer();
		else focusFind();
	});

	let overlayWas = false;
	let inspectorWas = false;
	$effect(() => {
		const open = chat.inspectorOpen;
		const overlay = covering.current && open;
		untrack(() => {
			const active = document.activeElement;
			if (overlay && !overlayWas) {
				void tick().then(() => {
					if (chat.inspectorOpen && covering.current) document.querySelector<HTMLElement>('.inspector')?.focus({ preventScroll: true });
				});
			} else if (inspectorWas && !open && (!active || active === document.body || active.closest('.inspector, [data-toggle="inspector"]'))) {
				focusComposer(document.querySelector('.inspector'));
			}
			inspectorWas = open;
			overlayWas = overlay;
		});
	});

	const settingsOpen = $derived(chat.inspectorOpen && !place);

	// The columns change at once, and then everything slides from where it was (motion.ts): the panels, and what stands in the
	// column of the conversation.
	const PARTS = '.conv-list, .inspector, .side-panel, .chat-title, .chat-head .back-link, .chat-head .ask, .msgs-inner, .composer-inner, .new-chat > *, .new-ideas > *, .proj-inner, .page-inner, .conv-tabs > *, .find-bar > *, .cmp-bar, .cmp-prompt, .cmp-cols, .tools-transition';
	let screen = $state<HTMLElement | null>(null);
	const listShown = $derived(chat.listOpen && !(beside && covering.current));
	const sides = $derived([beside, settingsOpen, listShown]);

	// The user drags the edges of the panels. A panel that lies over the conversation has no edge to drag.
	let room = $state(0);
	let sizing = $state.raw<{ key: PanelSize; size: number } | null>(null);
	const wanted = (key: PanelSize) => (sizing?.key === key ? sizing.size : prefs[key]);
	const besideList = $derived(listShown && !narrow.current);
	const besideSettings = $derived(settingsOpen && !covering.current && !beside);
	const widths = $derived(panelWidths(room, { list: besideList, settings: besideSettings }, { list: wanted('listWidth'), settings: wanted('inspectorWidth') }));
	// The part that an artifact or a file takes until the user changes it, as in the style below.
	const sideRoom = $derived(room - (besideList ? widths.list : 0));
	const side = $derived(narrow.current ? null : sideWidths(sideRoom, covering.current ? 1.15 / 2.15 : 0.5, wanted('sideShare')));
	const sized = (key: PanelSize) => wanted(key) !== null;
	let sidesWere: boolean[] | undefined;
	let slide: ((spring: Spring) => void) | undefined;
	let slideOpens = false;
	$effect.pre(() => {
		const now = sides;
		untrack(() => {
			const changed = sidesWere?.findIndex((open, index) => open !== now[index]) ?? -1;
			sidesWere = now;
			if (!screen || changed < 0) return;
			slideOpens = now[changed]!;
			slide = glide(screen.querySelectorAll<HTMLElement>(PARTS));
		});
	});
	$effect(() => {
		void sides;
		slide?.(slideOpens ? springs.smooth : springs.snappy);
		slide = undefined;
	});
	// The parts of a new conversation fade in their place while the first message takes the column, and the message box slides from
	// the place it has now.
	$effect.pre(() => {
		void centered;
		untrack(() => {
			holdPlace(screen?.querySelectorAll<HTMLElement>('.new-chat, .new-ideas') ?? []);
			composer?.hold();
		});
	});
	onMount(() => drawAhead(() => screen?.querySelectorAll<HTMLElement>('[data-away]') ?? []));

	// A press on the dim part beside them closes them, and the focus goes to the message box.
	function closeCovers() {
		if (narrow.current) chat.listOpen = false;
		if (covering.current) chat.inspectorOpen = false;
		focusComposer(document.querySelector('.inspector'));
	}

	// A press on an empty part of the conversation, out of the text and the buttons, puts the focus in the message box.
	const EMPTY = '.chat-main, .msgs-wrap, .msgs, .msgs-inner, .spacer, [data-message], .new-chat, .new-ideas, .composer-wrap, .composer-inner';
	function mainPress(event: MouseEvent) {
		if (event.button === 0 && event.target instanceof Element && event.target.matches(EMPTY)) focusComposer();
		else pressDone(event);
	}

	function openAddress(wanted: string) {
		void chat.open(wanted).finally(() => { if (id === wanted) arrived = wanted; }).then(
			(found) => {
				if (found || id !== wanted) return;
				toast.show(i18n.t('chat.notFound'), { tone: 'error' });
				void goto('#/chat', { replaceState: true });
			},
			(reason: unknown) => toast.show(i18n.t('chat.openFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' })
		);
	}

	// The name of the conversation in the title of the page, after the area.
	$effect(() => {
		if (scope.away) return;
		shell.detail = place ? i18n.t(chatPlaces[place].title) : opened ? opened.name : chat.current ? chat.current.name || i18n.t('chat.untitled') : i18n.t('chat.new');
		return () => (shell.detail = undefined);
	});

	// Saving and importing problems do not stop the work: they show as a message and clear.
	$effect(() => {
		const error = chat.error;
		if (error?.kind === 'save') toast.show(i18n.t('chat.saveFailed', { error: error.message }), { tone: 'error' });
		else if (error?.kind === 'import') toast.show(i18n.t('chat.importFailed', { error: error.message }), { tone: 'error' });
		else return;
		chat.error = null;
	});

	$effect(() => {
		const result = chat.imported;
		if (!result) return;
		chat.imported = null;
		const folder = result.backup;
		const reveal = folder ? { action: { label: i18n.t('chat.importBackupShow'), run: () => void api.reveal(folder) } } : {};
		if (result.failed > 0) toast.show(i18n.t('chat.importPartial', { done: result.conversations, total: result.expectedConversations, failed: result.failed }), { tone: 'error', ...reveal });
		else if (result.messages !== result.expectedMessages) toast.show(i18n.t('chat.importMessagesDiffer', { done: result.messages, total: result.expectedMessages }), { tone: 'error', ...reveal });
		else if (folder) toast.show(i18n.t('chat.importChecked', { count: result.conversations, messages: result.messages }), reveal);
		else if (result.conversations > 0) toast.show(i18n.t('chat.imported', { count: result.conversations }));
	});

	// Shortcuts of the chat (Settings > Keyboard shortcuts). The key codes work with a Hebrew keyboard layout too.
	function keydown(event: KeyboardEvent) {
		if (event.defaultPrevented || scope.away) return;
		if (covering.current && chat.inspectorOpen && event.key === 'Tab') keepPanelFocus(event);
		// A key that writes a letter, out of every field, writes it in the message box (type-to-focus).
		if (typesToComposer(event)) {
			const field = composerField();
			if (field && document.activeElement !== field) {
				field.setSelectionRange(field.value.length, field.value.length);
				field.focus({ preventScroll: true });
			}
			return;
		}
		if (event.key === 'Escape' && covering.current) closeCover(event);
		if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
		if (!event.shiftKey && event.code === 'BracketRight') {
			event.preventDefault();
			if (place) return;
			toggleSettings();
			return;
		}
		if (!event.shiftKey || (event.code !== 'KeyR' && event.code !== 'KeyC')) return;
		if (comparison || place) return event.preventDefault();
		const answer = turnsOf(chat.path).findLast((turn) => turn.kind === 'answer');
		// Ctrl+Shift+R also reloads the page in a browser: the chat takes it even without an answer.
		event.preventDefault();
		if (!answer || answer.kind !== 'answer') return;
		if (event.code === 'KeyR') {
			if (chat.current && !chat.isRunning(chat.current.id)) void chat.regenerate(answer.id);
			return;
		}
		navigator.clipboard.writeText(textOf(answer)).then(
			() => chat.markCopied(answer.id),
			() => toast.show(i18n.t('chat.copyFailed'), { tone: 'error' })
		);
	}

	// Esc closes the list or the settings that cover the conversation in a narrow window.
	// An Esc that a part inside took for itself (a search field that clears) is left to it.
	function closeCover(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		const inside = (selector: string) => event.target instanceof Element && event.target.closest(selector) !== null;
		if (narrow.current && chat.listOpen && inside('.conv-list')) {
			chat.listOpen = false;
			event.preventDefault();
			focusListToggle();
		} else if (chat.inspectorOpen && inside('.inspector, [data-toggle="inspector"], .composer-wrap')) {
			chat.inspectorOpen = false;
			event.preventDefault();
		}
	}

	function keepPanelFocus(event: KeyboardEvent) {
		const panel = document.querySelector('.inspector');
		if (!panel?.contains(document.activeElement)) return;
		const focusable = [...panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary')].filter((element) => element.checkVisibility());
		const first = focusable[0];
		const last = focusable.at(-1);
		// The panel itself has the focus when it opens.
		if (event.shiftKey ? document.activeElement !== first && document.activeElement !== panel : document.activeElement !== last) return;
		event.preventDefault();
		(event.shiftKey ? last : first)?.focus();
	}

	function hasFiles(event: DragEvent) {
		return !place && (event.dataTransfer?.types.includes('Files') ?? false);
	}

	function dragEnter(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		dragging += 1;
	}

	function dragLeave(event: DragEvent) {
		if (!hasFiles(event)) return;
		dragging = Math.max(0, dragging - 1);
	}

	function dragOver(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
	}

	function drop(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		dragging = 0;
		const files = [...(event.dataTransfer?.files ?? [])];
		if (files.length) void (opened ? projectScreen : composer)?.addFiles(files);
	}
</script>

<svelte:window onkeydown={keydown} />
{#snippet ideas()}<NewIdeas {attachments} onSuggest={(text) => composer?.fill(text)} />{/snippet}
<div bind:this={screen} bind:clientWidth={room} class={['chat', !settingsOpen && 'insp-closed', !chat.listOpen && 'list-closed', beside && 'side-open', side && sized('sideShare') && 'side-sized']} style:--list-size={sized('listWidth') ? `${widths.list}px` : undefined} style:--insp-size={sized('inspectorWidth') ? `${widths.settings}px` : undefined} style:--side-size={side && sized('sideShare') ? `${side.width}px` : undefined} data-chat>
	<!-- One head over the list, the conversation and its settings, so its buttons keep their place when a side opens. -->
	<ChatHead project={opened?.name} {place} bind:placeEnd={headEnd} renaming={renaming?.inList ? null : renaming?.id} onRename={rename} onRenamed={renamed} onToggleList={toggleList} onToggleSettings={toggleSettings} />
	<ConversationList open={listShown} {project} {place} renaming={renaming?.inList ? renaming.id : null} onRename={rename} onRenamed={renamed} />
	<!-- The drop target is the whole conversation; the message box has its own button to choose files. -->
	<!-- A press on an empty part is a mouse shortcut: the keyboard reaches the message box with Ctrl+L or by typing. -->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="chat-main" inert={beside && narrow.current} ondragenter={dragEnter} ondragleave={dragLeave} ondragover={dragOver} ondrop={drop} onclick={mainPress} oncopy={copyDone}>
		{#if place}
			{#if place === 'prompts'}
				{#await import('$lib/features/prompts/PromptLibrary.svelte') then { default: PromptLibrary }}<PromptLibrary {headEnd} />{/await}
			{:else}
				{#await import('./BinScreen.svelte') then { default: BinScreen }}<BinScreen {headEnd} />{/await}
			{/if}
		{:else}
			{#if settings.tabs}
				{#await import('./ConversationTabs.svelte') then { default: ConversationTabs }}<ConversationTabs />{/await}
			{/if}
			{#if finding && chat.current?.id === id}
				{#await import('./FindBar.svelte') then { default: FindBar }}<FindBar />{/await}
			{/if}
			{#if comparison}
				{#await import('./CompareView.svelte') then { default: CompareView }}
					{#key comparison}<CompareView {comparison} {settings} />{/key}
				{/await}
			{:else if chat.current}
				<MessageList {settings} />
			{:else if project}
				{#if opened}
					{#await import('$lib/features/projects/ProjectScreen.svelte') then { default: Screen }}
						{#key project}<Screen bind:this={projectScreen} project={opened} contextSize={info?.contextSize ?? 0} />{/key}
					{/await}
				{:else}
					<div class="loading">{#if projects.error}<p role="status">{i18n.t('chat.actionFailed', { error: projects.error })}</p>{:else}<Waiting text={i18n.t('project.loading')} shape={projectWait.stage === 'shape'} />{/if}</div>
				{/if}
			{:else if fresh}
				<NewChat children={centered ? undefined : ideas} />
			{:else}
				<!-- A conversation that is on its way from the manager. -->
				<div class="opening"></div>
			{/if}
			{#if chat.legacyToolsConflict}
				<div class="callout info tools-transition">
					<p role="status">{i18n.t('chat.toolsLegacy')}</p>
					<Button size="sm" onclick={() => void chat.followGlobalTools().catch(() => undefined)}>{i18n.t('chat.toolsUseGlobal')}</Button>
				</div>
			{/if}
			<Composer bind:this={composer} {settings} can={comparison ? comparison.can : abilities.can} reasoning={info?.reasoning} reasoningProfile={abilities.reasoningProfile} reasoningSaved={abilities.reasoningSaved} contextSize={info?.contextSize ?? 0} {centered} onFilesChanged={(files) => (attachments = files)} />
			{#if centered}<div class="new-ideas" in:takePlace out:yieldPlace>{@render ideas()}</div>{/if}
		{/if}
		{#if covering.current && settingsOpen && !(narrow.current && chat.listOpen)}
			<!-- A press on the conversation closes the settings over it. The message box stands above this and works at once. The
			     keyboard closes them with Esc or with their button in the head. -->
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
			<div class="cover-dim clear" aria-hidden="true" onclick={closeCovers}></div>
		{/if}
		{#if dragging > 0}
			<div class="drop-overlay" aria-hidden="true">
				<div class="drop-card"><Icon name="upload" /><b>{i18n.t(opened ? 'project.dropTitle' : 'chat.dropTitle')}</b><span>{i18n.t(opened ? 'project.dropText' : 'chat.dropText')}</span></div>
			</div>
		{/if}
	</div>
	<Inspector {settings} contextSize={info?.contextSize ?? 0} open={settingsOpen} covering={covering.current} reasoning={info?.reasoning} reasoningProfile={abilities.reasoningProfile} reasoningSaved={abilities.reasoningSaved} />
	{#if artifact}
		{#await import('./ArtifactPanel.svelte') then { default: ArtifactPanel }}
			<ArtifactPanel artifact={artifact.artifact} version={artifact.version} covering={narrow.current} />
		{/await}
	{/if}
	{#if file}
		{#await import('./FilePanel.svelte') then { default: FilePanel }}
			<FilePanel {file} covering={narrow.current} onClose={() => void closeFile()} />
		{/await}
	{/if}
	{#if besideList}
		<PanelEdge label={i18n.t('chat.listWidth')} controls="chat-list" at="start" width={widths.list} min={LIST.min} max={widths.listMax} normal={LIST.normal} onMove={(size) => (sizing = size === null ? null : { key: 'listWidth', size })} onDone={(size) => void prefs.setPanelSize('listWidth', size)} />
	{/if}
	{#if besideSettings}
		<PanelEdge label={i18n.t('chat.inspectorWidth')} controls="chat-settings" at="end" width={widths.settings} min={SETTINGS.min} max={widths.settingsMax} normal={SETTINGS.normal} onMove={(size) => (sizing = size === null ? null : { key: 'inspectorWidth', size })} onDone={(size) => void prefs.setPanelSize('inspectorWidth', size)} />
	{/if}
	{#if beside && side}
		<PanelEdge label={i18n.t('chat.sideWidth')} controls="chat-side" at="end" width={side.width} min={side.min} max={side.max} normal={side.normal} onMove={(size) => (sizing = size === null ? null : { key: 'sideShare', size: size / sideRoom })} onDone={(size) => void prefs.setPanelSize('sideShare', size === null ? null : size / sideRoom)} />
	{/if}
	{#if narrow.current && chat.listOpen}
		<!-- The keyboard closes the list with Esc or with its button in the head. -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="cover-dim" aria-hidden="true" transition:dim onclick={closeCovers}></div>
	{/if}
</div>
<div class="sr-only" role="status">{chat.copied ? i18n.t('chat.copied') : ''}</div>
<Late when={chat.viewer !== null} load={() => import('./FullView.svelte')}>{#snippet children({ default: FullView })}<FullView />{/snippet}</Late>
<!-- It loads with the first answer, so it is here also when the server stops in the middle. -->
<Late when={chat.error !== null || Object.keys(chat.running).length > 0} load={() => import('./ChatErrorDialog.svelte')}>{#snippet children({ default: ChatErrorDialog })}<ChatErrorDialog />{/snippet}</Late>

<style>
	/* The panels lie over the columns that wait for them, each on a layer of its own. So a panel that opens or closes costs one
	   layout, and then only the layers move. */
	.chat { position: relative; display: grid; grid-template-columns: var(--list-now) minmax(0, 1fr) var(--insp-now) 0px; grid-template-rows: auto minmax(0, 1fr); height: 100%; overflow: clip; background: var(--surface); --list-size: var(--list-w); --insp-size: var(--insp-w); --list-now: var(--list-size); --insp-now: var(--insp-size); }
	.chat.list-closed { --list-now: 0px; }
	.chat.insp-closed { --insp-now: 0px; }
	.chat.side-open { grid-template-columns: var(--list-now) minmax(0, 1fr) 0px minmax(0, 1fr); }
	.chat > :global(.chat-head) { grid-column: 1 / -1; }
	.chat > :global(:is(.conv-list, .inspector, .side-panel)) { position: absolute; grid-area: 2 / 1 / 3 / -1; inset-block: 0; }
	.chat > :global(.conv-list) { inset-inline-start: 0; --list-size: inherit; width: var(--list-size); z-index: 3; }
	.chat > :global(.inspector) { inset-inline-end: 0; --insp-size: inherit; width: var(--insp-size); z-index: 1; }
	/* Its width does not follow "side-open", so it keeps it while it leaves. */
	.chat > :global(.side-panel) { inset-inline-end: 0; width: calc((100% - var(--list-now)) / 2); z-index: 2; --list-now: inherit; }
	/* The edges to drag. A scroll bar can stand on the other side of the line: at the end of the list, and of the conversation. */
	.chat > :global(.edge) { position: absolute; grid-area: 2 / 1 / 3 / -1; inset-block: 0; z-index: 4; --list-size: inherit; --insp-size: inherit; }
	.chat > :global(.edge[aria-controls='chat-list']) { inset-inline-start: calc(var(--list-size) - 2px); }
	.chat > :global(.edge[aria-controls='chat-settings']) { inset-inline-end: calc(var(--insp-size) - 8px); }
	.chat > :global(.edge[aria-controls='chat-side']) { --side-size: inherit; --list-now: inherit; inset-inline-end: calc((100% - var(--list-now)) / 2 - 8px); }
	/* An artifact or a file slides over the settings, and shows them again when it leaves. */
	@media (min-width: 1181px) { .chat.side-open > :global(.inspector) { transform: none; } }
	.tools-transition { margin: 0 16px 8px; align-items: center; }
	.tools-transition p { flex: 1; margin: 0; }
	/* The column goes on under the list and keeps the room of the list free (--list-now). So its areas that scroll do not move when
	   the list opens or closes: only their content does, and it comes out from under the list. */
	.chat-main { grid-area: 2 / 1 / 3 / 3; position: relative; z-index: 0; --list-now: inherit; padding-inline-start: var(--list-now); display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface); }
	.opening { flex: 1; }
	.new-ideas { flex: 1 1 0; min-height: 60px; overflow: auto; scrollbar-gutter: stable; padding-block: 0 16px; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline: calc(24px + var(--list-now)) calc(24px - var(--bar, 0px)); }
	.loading { flex: 1; margin: 0; padding: 26px 24px; font-size: 13px; color: var(--text-2); }
	.chat-main :global(:is(.page, .page-top, .page-scroll)) { --list-now: inherit; }
	.chat-main :global(:is(.page-top, .page-scroll)) { margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: var(--list-now); }
	.drop-overlay { position: absolute; inset: 8px; --list-now: inherit; inset-inline-start: calc(8px + var(--list-now)); z-index: 6; display: grid; place-items: center; border: 2px dashed var(--accent); border-radius: var(--r-m); background: color-mix(in srgb, var(--surface) 88%, transparent); pointer-events: none; }
	.drop-card { display: grid; justify-items: center; gap: 6px; text-align: center; font-size: 13px; color: var(--text-2); }
	.drop-card b { font-size: 16px; color: var(--text); }
	.drop-card :global(svg.i) { width: 28px; height: 28px; color: var(--accent); }
	.cover-dim { position: absolute; grid-area: 2 / 1 / 3 / -1; inset: 0; z-index: 4; background: color-mix(in srgb, var(--text) 18%, transparent); }
	/* The settings lie over the conversation without a shade, so what they change stays in sight. The message box is beside them. */
	.cover-dim.clear { background: none; z-index: 2; }
	/* It has no position of its own: the box measures its place in the column (growing.ts). */
	.chat-main > :global(.composer-wrap) { z-index: 3; }
	@media (max-width: 1180px) {
		.chat { grid-template-columns: var(--list-now) minmax(0, 1fr); }
		.chat.side-open { grid-template-columns: 0px minmax(0, 1fr) minmax(0, 1.15fr); --list-now: 0px; }
		.chat > :global(.side-panel) { width: calc(100% * 1.15 / 2.15); }
		.chat > :global(.edge[aria-controls='chat-side']) { inset-inline-end: calc(100% * 1.15 / 2.15 - 8px); }
		.chat > :global(.inspector) { z-index: 5; box-shadow: var(--shadow); }
		.chat:not(.insp-closed) > .chat-main { --insp-size: inherit; }
		.chat:not(.insp-closed) > .chat-main > :global(:is(.composer-wrap, .new-chat, .new-ideas)) { --insp-size: inherit; margin-inline-end: min(var(--insp-size), 85%); }
	}
	@media (max-width: 999px) {
		.chat, .chat.side-open { grid-template-columns: minmax(0, 1fr); --list-now: 0px; }
		.chat-main { grid-area: 2 / 1; }
		.chat > :global(.conv-list) { width: min(var(--list-size), 85%); z-index: 6; box-shadow: var(--shadow); }
		.chat > :global(.side-panel) { width: 100%; z-index: 6; }
		.chat > :global(.inspector) { width: min(var(--insp-size), 85%); }
	}
	@media (min-width: 1000px) {
		.chat.side-open.side-sized { grid-template-columns: var(--list-now) minmax(0, 1fr) 0px var(--side-size); }
		.chat.side-sized > :global(.side-panel) { --side-size: inherit; width: var(--side-size); }
		.chat.side-sized > :global(.edge[aria-controls='chat-side']) { inset-inline-end: calc(var(--side-size) - 8px); }
	}
	@media (min-width: 1000px) and (max-width: 1180px) { .chat.side-open.side-sized { grid-template-columns: 0px minmax(0, 1fr) var(--side-size); } }
</style>
