<script lang="ts">
	import 'virtual:spark-tokens.css';
	import '$lib/design-system/styles/base.css';
	import '$lib/design-system/styles/screens.css';
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { api, diagnosticsUrl } from '$lib/api/client';
	import { saveLink } from '$lib/files';
	import { describeError, errorText } from '$lib/api/errors';
	import Keep from '$lib/design-system/components/Keep.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import SparkDefs from '$lib/design-system/components/SparkDefs.svelte';
	import Titlebar from '$lib/design-system/components/Titlebar.svelte';
	import TipHost from '$lib/design-system/components/TipHost.svelte';
	import ToastHost from '$lib/design-system/components/ToastHost.svelte';
	import { keepCaret } from '$lib/design-system/caret';
	import { layerOpen } from '$lib/design-system/frame';
	import { frameFirst } from '$lib/design-system/frame-first.svelte';
	import { FADE_MS, reducedMotion, rise, springs } from '$lib/design-system/motion';
	import { watchPresses } from '$lib/design-system/origin';
	import { provideToaster } from '$lib/design-system/toast.svelte';
	import { provideSwapAsk } from '$lib/features/models/swap.svelte';
	import { ChatStore, setChat } from '$lib/features/chat/chat.svelte';
	import { composerField } from '$lib/features/chat/focus';
	import { openCompare } from '$lib/features/chat/new-chat';
	import { chatPlaces, placeOf, type ChatPlace } from '$lib/features/chat/places';
	import { chatScreen } from '$lib/features/chat/screen.svelte';
	import { aheadScreens, loadAhead, loadNow } from '$lib/features/shell/ahead';
	import { area, areaOfRoute, visibleAreas } from '$lib/features/shell/areas';
	import type { SettingEntry } from '$lib/features/settings/setting-index';
	import CommandTrigger from '$lib/features/shell/CommandTrigger.svelte';
	import { forChat } from '$lib/features/models/model-info';
	import { examplePrompts } from '$lib/features/prompts/examples';
	import { ProjectStore, setProjects } from '$lib/features/projects/projects.svelte';
	import { SamplingStore, setSampling } from '$lib/features/sampling/sampling.svelte';
	import { PromptStore, setPrompts } from '$lib/features/prompts/prompts.svelte';
	import type { CommandContext } from '$lib/features/shell/commands';
	import ConnectionNotice from '$lib/features/shell/ConnectionNotice.svelte';
	import PortNotice from '$lib/features/shell/PortNotice.svelte';
	import EngineStrip from '$lib/features/shell/EngineStrip.svelte';
	import NavRail from '$lib/features/shell/NavRail.svelte';
	import RightClick from '$lib/features/shell/RightClick.svelte';
	import { restartServer } from '$lib/features/server/restart';
	import { provideShell, ShellState } from '$lib/features/shell/shell.svelte';
	import { setTools, ToolsStore } from '$lib/features/tools/tools.svelte';
	import { watchBar } from '$lib/design-system/scroll-bar';
	import { localeInfo, translate, type MessageKey, type Params } from '$lib/i18n';
	import { desktop } from '$lib/platform/desktop';
	import { readAppearance } from '$lib/state/appearance';
	import { setVoice, VoiceStore } from '$lib/features/voice/voice.svelte';
	import { provideLive } from '$lib/state/live.svelte';
	import { openingLive } from '$lib/state/opening.svelte';
	import { Preferences, providePreferences, type ThemeChoice } from '$lib/state/preferences.svelte';
	import { setUiScope } from '$lib/state/ui-scope';

	let { children }: { children: Snippet } = $props();

	function storage(): Storage | undefined {
		try {
			return window.localStorage;
		} catch {
			return undefined;
		}
	}

	const prefs = providePreferences(new Preferences(storage()));
	const live = provideLive(openingLive);
	const shell = provideShell(new ShellState());
	setUiScope({
		get locale() {
			return prefs.locale;
		},
		get dir() {
			return localeInfo[prefs.locale].dir;
		},
		get theme() {
			return prefs.resolvedTheme;
		},
		get level() {
			return prefs.level;
		},
		portal: undefined
	});
	onDestroy(watchBar());
	const toaster = provideToaster();
	const swap = provideSwapAsk();
	const tools = setTools(new ToolsStore(live));
	// The conversations live for the whole window, so an answer keeps writing while another screen is open.
	const projects = setProjects(new ProjectStore(live));
	const sampling = setSampling(new SamplingStore(live));
	const chat = setChat(new ChatStore(live, tools, storage(), projects, sampling));
	$effect(() => {
		void live.ui?.values.tools;
		void live.mcp;
		untrack(() => chat.recheckToolApprovals());
	});
	// Svelte keeps the "?" of an optional arrow parameter in its output, so params has a default instead.
	const t = (key: MessageKey, params: Params = {}) => translate(prefs.locale, key, params);
	setPrompts(new PromptStore(live, () => examplePrompts(t)));
	setVoice(new VoiceStore(live, () => prefs.locale));

	// The small window of a quick question shows only its page.
	const quick = $derived(page.route.id === '/quick');
	// Windows opened the app to show a file or a model, so nothing else may cover it.
	const opened = page.route.id?.startsWith('/open') ?? false;
	const appearance = $derived(readAppearance(live.ui?.values.appearance));
	const current = $derived(areaOfRoute(page.route.id));
	// The mark of the rail leaves with the press, while the screen is still on its way.
	const headed = $derived(navigating.to ? areaOfRoute(navigating.to.route.id) : current);
	// The chat stays alive behind the other screens, with the address it had. It starts with the first visit.
	let seat: { id: string; project: string; place: ChatPlace | null } | undefined;
	const chatSeat = $derived.by(() => (current === 'chat' ? (seat = { id: page.params.id ?? '', project: page.params.project ?? '', place: placeOf(page.route.id) }) : seat));
	// The page title names the screen and what is open in it: the screen reader says it after each move (SvelteKit reads the title out).
	const title = $derived.by(() => {
		const base = page.route.id === '/gallery' ? t('screen.gallery') : quick ? t('quick.title') : current ? t(area(current).title) : undefined;
		return [base && shell.detail ? `${base} · ${shell.detail}` : base, 'Spark Edge'].filter(Boolean).join(' - ');
	});
	const chatHref = $derived(chat.current ? `#/chat/${chat.current.id}` : area('chat').href);
	const managerPort = $derived(live.status?.manager_port ?? ((typeof location !== 'undefined' && Number(location.port)) || 7272));
	const apiUrl = $derived(`http://127.0.0.1:${managerPort}/v1`);

	async function setTheme(theme: ThemeChoice) {
		if (!(await prefs.setTheme(theme))) toaster.show(t('cmd.themeSaveFailed'), { tone: 'error' });
	}

	async function copyApiUrl() {
		try {
			await navigator.clipboard.writeText(apiUrl);
			toaster.show(t('cmd.apiCopied'));
		} catch {
			toaster.show(t('cmd.copyFailed', { url: apiUrl }), { tone: 'error' });
		}
	}

	async function restart() {
		const result = await restartServer(t, prefs.locale, live.status?.config?.manager_port ?? managerPort);
		toaster.show(result.text, result.failed ? { tone: 'error' } : {});
	}

	async function reloadModel(id: string) {
		const name = live.library?.models.find((model) => model.id === id)?.display_name ?? id;
		try {
			await api.unloadModel(id);
			await chat.load(id);
			toaster.show(t('model.loadStarted', { model: name }));
		} catch (error) {
			toaster.show(errorText(describeError(error, prefs.locale)), { tone: 'error' });
		}
	}

	function downloadDiagnostics() {
		saveLink(diagnosticsUrl);
		toaster.show(t('cmd.diagnosticsStarted'));
	}

	// A result of the search window: the conversation opens at the message with the words.
	function openFound(id: string, query: string, message: string) {
		chat.find.open(id, query, message);
		void goto(`#/chat/${id}`);
	}

	function openSetting(entry: SettingEntry) {
		shell.setting = entry;
		void goto(`#/settings/${entry.panel}`);
	}

	// The way back from the prompt library and the recycle bin. The first load has no address before it (its url is null).
	// The gallery has a back arrow of its own, so it is no way back: the two arrows would lead to each other.
	afterNavigate(({ from, to }) => {
		if (placeOf(to?.route.id) && from?.url && !placeOf(from.route.id) && from.route.id !== '/gallery') shell.back = from.url.hash;
	});

	// A screen is slow to build the first time, and while a model works. Then its frame comes first. The chat stays alive, so it needs none.
	const built = new Set<string>();
	beforeNavigate(({ from, to }) => {
		const next = areaOfRoute(to?.route.id);
		frameFirst(next !== null && next !== 'chat' && next !== areaOfRoute(from?.route.id) && (working() || !built.has(next)));
	});
	afterNavigate(({ to }) => {
		built.add(areaOfRoute(to?.route.id) ?? '');
		frameFirst(false);
	});

	// A screen of another area rises a little and clears. It works from its first picture: nothing waits for the end of the motion.
	let content = $state<HTMLElement | null>(null);
	afterNavigate(({ from, to, type }) => {
		if (type === 'enter' || areaOfRoute(from?.route.id) === areaOfRoute(to?.route.id) || layerOpen('[role="dialog"], [role="alertdialog"]')) return;
		for (const node of content?.children ?? []) if (!node.matches('.unavailable, .banner, .port-notice, .away')) rise(node as HTMLElement, 8, springs.snappy);
	});

	// The other screens come while nothing else needs the computer.
	const working = () => Boolean(live.status?.power?.saving) || live.models.some((model) => model.status.value === 'loading') || Object.values(live.metrics?.models ?? {}).some((model) => model.generating);
	$effect(() => {
		if (quick || !live.ready) return;
		return untrack(() => {
			const shown = visibleAreas(prefs.level).map((item) => item.id);
			return loadAhead(working, undefined, aheadScreens.filter((path) => shown.includes(areaOfRoute(path.slice(2)) ?? 'chat')));
		});
	});

	const afterPicture = (then: () => void) => requestAnimationFrame(() => requestAnimationFrame(then));
	// The window of Windows shows the mark of the program until here. Then the page comes under a cover, which goes when the mark has drawn
	// itself, and a window without that cover lets the page come by itself. Only once: a page that loads again is there at once.
	let app = $state<HTMLElement | null>(null);
	$effect(() => {
		if (!desktop.native || quick || !app) return;
		const node = app;
		const store = window.sessionStorage;
		const again = store.getItem('spark-ui.drawn') !== null;
		store.setItem('spark-ui.drawn', '1');
		if (!again) {
			// Not 0: the page draws all of itself out of sight, so nothing is left to draw when it comes.
			node.style.opacity = '0.001';
			const clear = (event: Event | null = null) => {
				clearTimeout(timer);
				removeEventListener('spark-edge-visible', clear);
				if (!node.style.opacity) return;
				node.style.opacity = '';
				if (event instanceof CustomEvent && event.detail === 'covered') return afterPicture(() => desktop.send('window:shown'));
				node.animate([{ opacity: 0 }, { opacity: 1 }], reducedMotion() ? FADE_MS : 150);
			};
			// Without a word from the window the page shows by itself.
			const timer = setTimeout(() => clear(), 2000);
			addEventListener('spark-edge-visible', clear);
		}
		afterPicture(() => desktop.send('window:drawn'));
	});

	// What the search window makes its commands of. The commands themselves come with its code.
	const commandContext: CommandContext = $derived({
		t,
		level: prefs.level,
		library: live.library?.models ?? [],
		runtime: live.models,
		conversations: chat.list,
		projects: projects.list,
		apiUrl,
		go: (href) => void goto(href),
		setTheme: (theme) => void setTheme(theme),
		copyApiUrl: () => void copyApiUrl(),
		downloadDiagnostics,
		restartServer: () => void restart(),
		reloadModel: (id) => void reloadModel(id),
		openOnboarding: () => (shell.onboardingOpen = true),
		openPrompts: () => void goto(chatPlaces.prompts.href),
		openExport: () => (shell.exporting = chat.current ? { kind: 'conversation', id: chat.current.id } : { kind: 'all' }),
		openBin: () => void goto(chatPlaces.bin.href),
		newProject: () => shell.newProject(),
		newChat,
		compare: () => openCompare(chat)
	});

	function newChat() {
		chat.draft.project = undefined;
		chat.compare.forgetNew();
		void goto('#/chat').then(() => composerField()?.focus());
	}

	// The English letter of a key. With a Hebrew keyboard layout the key writes a Hebrew letter (Ctrl+K gives Lamed),
	// so the place of the key on the keyboard (event.code) tells which letter the shortcut means.
	function letterOf(event: KeyboardEvent): string {
		const key = event.key.toLowerCase();
		if (/^[a-z,]$/.test(key)) return key;
		if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
		return event.code === 'Comma' ? ',' : key;
	}

	// The search window comes with the first sign that it will open (the Ctrl key, the pointer or the focus on its button), so
	// the start of the app does not wait for it and the first opening hardly does.
	const loadPalette = () =>
		import('$lib/features/shell/CommandPalette.svelte').catch((reason: unknown) => {
			shell.paletteOpen = false;
			throw reason;
		});
	const paletteSoon = () => void loadPalette().catch(() => undefined);

	// Until it is there, the words after Ctrl+K are kept for it, and do not reach the message box.
	function keydownEarly(event: KeyboardEvent) {
		if (!shell.paletteOpen || shell.early === null || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Escape') shell.paletteOpen = false;
		else if (event.key === 'Backspace') shell.early = shell.early.slice(0, -1);
		else if (event.key.length === 1) shell.early += event.key;
	}

	// Shortcuts of the whole window. The chat adds its own (Ctrl+Shift+R, Ctrl+Shift+C, Ctrl+]) in its screen.
	function keydown(event: KeyboardEvent) {
		if (quick) return;
		if (event.key === 'Control') paletteSoon();
		// Alt and a digit go to a screen (below).
		if (event.key === 'Alt' && !event.repeat && !working()) loadNow(visibleAreas(prefs.level).map((item) => item.href));
		const key = letterOf(event);
		const ctrl = event.ctrlKey || event.metaKey;
		if (ctrl && !event.shiftKey && !event.altKey && key === 'k') {
			event.preventDefault();
			shell.togglePalette();
			return;
		}
		if (shell.paletteOpen) return;
		if (ctrl && !event.shiftKey && !event.altKey && key === 'n') {
			event.preventDefault();
			newChat();
			return;
		}
		// Ctrl+L goes to the message box of the chat, when the screen has one.
		if (ctrl && !event.shiftKey && !event.altKey && key === 'l') {
			const composer = composerField();
			if (composer?.checkVisibility()) {
				event.preventDefault();
				composer.focus();
			}
			return;
		}
		if (ctrl && !event.shiftKey && !event.altKey && key === ',') {
			event.preventDefault();
			void goto('#/settings');
			return;
		}
		// Alt and the arrow that points back follow the back arrow of an inner page: the right arrow in Hebrew. With no back
		// arrow on the screen, or with the other arrow, the window goes through its history as usual.
		if (event.altKey && !ctrl && !event.shiftKey && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
			const back = [...document.querySelectorAll<HTMLElement>('main [data-back]')].find((link) => link.checkVisibility());
			const toward = localeInfo[prefs.locale].dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
			if (back && event.code === toward && !layerOpen('[role="dialog"], [role="alertdialog"]')) {
				event.preventDefault();
				if (back instanceof HTMLAnchorElement) void goto(back.getAttribute('href') ?? '#/');
				else back.click();
			}
			return;
		}
		if (event.altKey && !ctrl && /^[1-7]$/.test(event.key)) {
			const target = visibleAreas(prefs.level)[Number(event.key) - 1];
			if (!target) return;
			event.preventDefault();
			// The chat gives the focus to its message box (8.3.7); the other screens keep it on the rail.
			void goto(target.id === 'chat' ? chatHref : target.href).then(() => {
				if (target.id !== 'chat') document.querySelector<HTMLElement>(`.rail [data-area="${target.id}"]`)?.focus();
			});
		}
	}

	$effect(() => {
		const root = document.documentElement;
		root.lang = localeInfo[prefs.locale].tag;
		root.dir = localeInfo[prefs.locale].dir;
		root.dataset.theme = prefs.resolvedTheme;
		// The window paints its own frame and Mica layer in the same theme.
		desktop.send(prefs.resolvedTheme === 'dark' ? 'window:theme:dark' : 'window:theme:light');
	});

	$effect(() => {
		const stopTheme = prefs.watchSystemTheme(matchMedia('(prefers-color-scheme: dark)'));
		void prefs.connect();
		const stopLive = live.start();
		return () => {
			stopTheme();
			stopLive();
		};
	});

	// A window grows out of the button that opened it.
	$effect(watchPresses);
	$effect(keepCaret);

	// Settings > Appearance: the text and width of the chat, less motion, Mica and the CSS of the user.
	$effect(() => {
		const root = document.documentElement;
		root.style.setProperty('--chat-scale', String(appearance.textScale / 100));
		root.style.setProperty('--read-w', `${appearance.readingWidth}px`);
		// Battery saving also stops the animations while the computer runs on its battery.
		root.classList.toggle('reduce-motion', appearance.reduceMotion || Boolean(live.status?.power?.saving));
	});
	$effect(() => {
		if (quick) return;
		if (appearance.mica) {
			desktop.send('window:backdrop:mica');
		} else {
			desktop.send('window:backdrop:none');
			delete document.documentElement.dataset.backdrop;
		}
	});
	$effect(() => {
		const css = appearance.customCss;
		if (!css.trim()) return;
		// A text node: the CSS cannot add elements or scripts to the page. The page policy blocks outside images and fonts.
		const style = document.createElement('style');
		style.dataset.customCss = '';
		style.textContent = css;
		document.head.append(style);
		return () => style.remove();
	});

	// A model whose file was deleted left the library: a short notice in the open windows, once (wave UI-8.1).
	let noticeShown = Date.now();
	$effect(() => {
		const notice = live.library?.removed_notice;
		if (!notice?.at_ms || !notice.models?.length || notice.at_ms <= noticeShown) return;
		noticeShown = notice.at_ms;
		if (quick) return;
		const parts = [t('model.removedDeleted', { models: notice.models.join(', '), count: notice.models.length })];
		if (notice.default) parts.push(t('model.removedDefault'));
		if (notice.helper) parts.push(t('model.removedHelper'));
		toaster.show(parts.join(' '));
	});

	// The moment the first screen shows the state of Spark Edge, for the speed checks of the app (wave UI-8).
	$effect(() => {
		if (live.ready && performance.getEntriesByName('spark:ready').length === 0) performance.mark('spark:ready');
	});

	// Another window changed the language, the theme or the level: this window follows.
	$effect(() => {
		if (live.application) prefs.applyApplication(live.application);
	});
	$effect(() => {
		if (!live.ui) return;
		prefs.applyUi(live.ui);
		// Answers that were not finished go on in the main window.
		if (!quick) void untrack(() => chat.startPending());
	});
	// What the chat has to say while another screen, or another conversation, is open.
	$effect(() => {
		const notice = chat.notice;
		if (!notice) return;
		chat.notice = null;
		if (notice.kind === 'otherWindow') toaster.show(t('call.otherWindow'), { tone: 'error' });
		else if (notice.kind === 'alwaysFailed') toaster.show(t('call.alwaysFailed', { error: notice.error }), { tone: 'error' });
		else if (notice.kind === 'compactFailed') toaster.show(t('compact.autoFailed', { error: notice.reason ? t(notice.reason === 'cut' ? 'compact.cut' : 'compact.empty') : notice.error }), { tone: 'error' });
		else if ((current !== 'chat' && !quick) || placeOf(page.route.id) || chat.current?.id !== notice.conversation) {
			const { conversation, name } = notice;
			toaster.show(t('call.needsApproval', { name: name || t('chat.untitled') }), { action: { label: t('call.toConversation'), run: () => void goto(`#/chat/${conversation}`) } });
		}
	});
	// The first-run wizard opens by itself once: on a computer with no models, before it ever ran or was skipped.
	let onboardingChecked = false;
	$effect(() => {
		if (onboardingChecked || opened || quick || !live.ui || !live.library) return;
		onboardingChecked = true;
		const models = live.library.models.filter(forChat);
		if (!live.ui.values.onboarding && models.length === 0) shell.onboardingOpen = true;
	});

	// Another window changed a conversation: the list (and the palette) follows.
	$effect(() => {
		void live.conversations;
		void chat.sync();
	});
	$effect(() => {
		void live.projects;
		if (live.ready) void projects.load();
	});
	// A model that came to the library can have saved values from before.
	let samplingFor = -1;
	$effect(() => {
		void live.sampling;
		const catalog = live.library?.catalog_revision ?? -1;
		if (!live.ready) return;
		untrack(() => void sampling.load(samplingFor !== catalog));
		samplingFor = catalog;
	});
	$effect(() => {
		if (live.ui?.values.chat) void untrack(() => sampling.moveOldValues(t('smp.oldValues')));
	});
</script>

<svelte:head><title>{title}</title></svelte:head>
<svelte:window onkeydowncapture={keydownEarly} onkeydown={keydown} />

<SparkDefs />
{#if quick}
	{@render children()}
{:else}
	<div class="app" bind:this={app}>
		<Titlebar>
			{#snippet center()}<CommandTrigger expanded={shell.paletteOpen} onsoon={paletteSoon} onclick={() => shell.togglePalette()} />{/snippet}
		</Titlebar>
		<NavRail current={headed} level={prefs.level} {chatHref} />
		<main class="content" bind:this={content}>
			{#if chatScreen.drawn && chatSeat}<Keep shown={current === 'chat'}><chatScreen.drawn {...chatSeat} /></Keep>{/if}
			{@render children()}
			<ConnectionNotice />
			<PortNotice url={apiUrl} onCopy={() => void copyApiUrl()} />
		</main>
		<EngineStrip />
	</div>
	<Late when={shell.paletteOpen} load={loadPalette}>
		{#snippet children({ default: CommandPalette })}
			<CommandPalette bind:open={shell.paletteOpen} bind:searchIn={shell.searchIn} context={commandContext} conversations={chat.list} search={(text, signal) => chat.search(text, signal)} go={(href) => void goto(href)} find={openFound} showSetting={openSetting} early={() => shell.takeEarly()} />
		{/snippet}
	</Late>
	<Late when={shell.projectOpen} load={() => import('$lib/features/projects/ProjectDialog.svelte')}>
		{#snippet children({ default: ProjectDialog })}<ProjectDialog />{/snippet}
	</Late>
	<Late when={shell.exporting !== null} load={() => import('$lib/features/export/ExportDialog.svelte')}>
		{#snippet children({ default: ExportDialog })}<ExportDialog />{/snippet}
	</Late>
	<Late when={(live.downloads?.jobs ?? []).some((job) => job.status !== 'completed')} load={() => import('$lib/features/models/Arrivals.svelte')}>
		{#snippet children({ default: Arrivals })}<Arrivals />{/snippet}
	</Late>
	<Late when={shell.onboardingOpen} load={() => import('$lib/features/onboarding/Onboarding.svelte')}>
		{#snippet children({ default: Onboarding })}<Onboarding />{/snippet}
	</Late>
{/if}
<ToastHost {toaster} />
<TipHost />
<Late when={swap.question !== null} load={() => import('$lib/features/models/SwapDialog.svelte')}>
	{#snippet children({ default: SwapDialog })}<SwapDialog ask={swap} />{/snippet}
</Late>
<RightClick />

<style>
	.app { display: grid; grid-template-columns: var(--rail-w) minmax(0, 1fr); grid-template-rows: var(--title-h) minmax(0, 1fr) var(--strip-h); height: 100vh; min-width: 1000px; background: var(--chrome); }
	.app :global(.titlebar) { grid-column: 1 / -1; background: var(--chrome); }
	.content { grid-column: 2; grid-row: 2; position: relative; overflow: hidden; background: var(--layer); border-start-start-radius: 12px; --corner: round; border-block-start: 1px solid var(--border); border-inline-start: 1px solid var(--border); }
	/* At 200% zoom or in a narrow window the screens fit down to 640 x 320 points. Below that the page scrolls, so nothing is cut. */
	@media (max-width: 999px) { .app { min-width: 640px; } }
	.app { min-height: 320px; }
</style>
