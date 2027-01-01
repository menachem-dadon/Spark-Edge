<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { growing, type Growing } from '$lib/design-system/growing';
	import { swap } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { suggestPrompts, usePrompts } from '$lib/features/prompts/prompts.svelte';
	import type { Prompt } from '$lib/features/prompts/types';
	import { firstVariable, variablesOf } from '$lib/features/prompts/variables';
	import { insertSpeech, VOICE_FILE } from '$lib/features/voice/message';
	import { useVoice, voiceProblem, type EndReason } from '$lib/features/voice/voice.svelte';
	import { promptContent } from '$lib/features/tools/resources';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import type { WorkspaceFile, WorkspaceFiles } from '$lib/features/tools/types';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import { listingName, pastedName, pasteAsFile } from './file-names';
	import type { Capability, FileProblem } from './files';
	import { TILE } from './media-size';
	import { usedTokens } from './compaction';
	import { composerField, focusComposer, menuClosed, returnFocus } from './focus';
	import ContextRing from './ContextRing.svelte';
	import GenStatus from './GenStatus.svelte';
	import { warmMarkdown } from './markdown-library';
	import { chatPlaces } from './places';
	import type { ChatSettings } from './settings';
	import { findPrompts, replaceTrigger, shareRows, triggerAt, type ServerPrompt, type Trigger } from './suggest';
	import SuggestMenu, { type Suggestion } from './SuggestMenu.svelte';
	import ToolsPopover from './ToolsPopover.svelte';
	import type { Attachment } from './types';
	import { levelOf, reasoningMenu, reasoningName, type ReasoningCapabilities, type ReasoningProfile } from './reasoning';
	import ReasoningSlider from './ReasoningSlider.svelte';

	// The message box (3.12 to 3.18, 15.2, 15.3): text, attached files, files of the working folder after "@", prompts of the
	// library and of MCP servers after "/", speech, the thinking depth, the tools, and send or stop.
	interface Props {
		settings: ChatSettings;
		can: Capability;
		contextSize: number;
		reasoning?: ReasoningCapabilities;
		reasoningProfile?: ReasoningProfile;
		reasoningSaved?: string;
		onFilesChanged?: (files: readonly Attachment[]) => void;
		// The box of the small window for a quick question: the text, the files, the thinking depth and send, and the
		// conversation stays in its window.
		compact?: boolean;
		// In a new conversation the box stands in the middle of the screen, and the ideas are under it.
		centered?: boolean;
	}

	let { settings, can, contextSize, reasoning, reasoningProfile = {}, reasoningSaved, onFilesChanged, compact = false, centered = false }: Props = $props();
	const chat = useChat();
	const tools = useTools();
	const library = usePrompts();
	const projects = useProjects();
	const voice = useVoice();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const uid = $props.id();
	const MENU_ITEMS = 5;
	// Where the microphone stands. 'send': the send button is the microphone while the box is empty, and no other one shows.
	// 'beside': it always shows next to the send button, for a send button that does something else in an empty box.
	const MIC_PLACE = 'send' as 'send' | 'beside';
	// The text and the files are in the store, so they are still here after a visit to another screen.
	// The formatted text is off by itself, so its code comes only for who turned it on.
	let live = $state.raw<typeof import('./LiveMarkdown.svelte').default>();
	const LiveMarkdown = $derived(settings.liveMarkdown ? live : undefined);
	$effect(() => {
		if (settings.liveMarkdown) import('./LiveMarkdown.svelte').then((module) => (live = module.default), () => undefined);
	});

	$effect(() => onFilesChanged?.(chat.draftFiles));
	let preparing = $state(0);
	let field = $state<HTMLTextAreaElement | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let pasted = 0;
	// The menu above the box: what opened it, the chosen row, and the files that were found.
	let trigger = $state<Trigger | null>(null);
	let selected = $state(0);
	let found = $state<WorkspaceFiles | null>(null);
	let searchError = $state('');
	let searching: AbortController | null = null;
	let filling = $state<ServerPrompt | null>(null);
	let fillingOwn = $state<Prompt | null>(null);
	let resources = $state(false);
	// The whole message box: the small forms open above it, where the list of "/" was.
	let box = $state<HTMLElement | null>(null);
	let wrap = $state<HTMLElement | null>(null);
	let speechOpen = $state(false);

	const conversationId = $derived(chat.current?.id);
	const running = $derived(conversationId ? chat.running[conversationId] : undefined);
	// A question for two models: each answer shows its own state, so the box has only send and stop.
	const comparison = $derived(compact ? null : chat.compare.open);
	// From the press until the answer begins: a new conversation is made meanwhile, and the button already stops.
	let sending = $state(false);
	let stopAsked = false;
	const begun = $derived(comparison ? comparison.running : running !== undefined);
	const writing = $derived(sending || begun);
	$effect(() => {
		if (begun) sending = false;
	});
	// The message being written, or the last one with numbers.
	const last = $derived(chat.path.findLast((message) => message.role === 'assistant' && (running !== undefined || message.timings !== undefined)));
	// The tokens of the conversation: what the answer that is written now reads and writes, or what the last one did.
	const used = $derived(running && running.prompt > 0 ? running.prompt + running.tokens : (usedTokens(chat.path) ?? 0));
	// The project that the first message of a new conversation goes into.
	const project = $derived(chat.current ? undefined : projects.find(chat.draft.project));
	// How deep the model thinks in the next answer. Nothing for a model that does not think, and until its page was read.
	const thinking = $derived(reasoningSaved === undefined ? undefined : levelOf(reasoningMenu(reasoning, reasoningProfile), reasoning, reasoningSaved, settings.reasoning));
	// Only a model that is known to use tools gets them, so only then there is a button.
	const usesTools = $derived(chat.supportsTools(chat.model || chat.standby) === true);
	let depthOpen = $state(false);
	let depth = $state<ReturnType<typeof ReasoningSlider> | null>(null);
	// The conversation chose its own thinking depth.
	const ownReasoning = $derived(Object.hasOwn(chat.current?.settings ?? chat.draft.settings, 'reasoning'));
	const problemText: Record<FileProblem, MessageKey> = { empty: 'chat.fileEmpty', unreadable: 'chat.fileUnreadable', vision: 'chat.fileVision', audio: 'chat.fileAudio', tooLarge: 'chat.fileTooLarge' };
	const ownPrompts = $derived(trigger?.kind === 'prompt' ? suggestPrompts(library.list, trigger.query) : []);
	const prompts = $derived(shareRows(ownPrompts, trigger?.kind === 'prompt' ? findPrompts(tools.servers, trigger.query) : [], MENU_ITEMS));
	const matches = $derived(trigger?.kind === 'file' ? (found?.files ?? []).slice(0, MENU_ITEMS) : []);
	const menu = $derived.by(() => {
		if (trigger?.kind === 'prompt') {
			const items: Suggestion[] = [
				...prompts.own.map((prompt) => ({ id: prompt.id, name: prompt.name, tag: `/${prompt.shortcut}`, keys: true, detail: prompt.text })),
				...prompts.server.map(({ server, prompt }) => ({ id: `${server.id} ${prompt.name}`, name: prompt.title || prompt.name, tag: `/${prompt.name}`, keys: true, detail: prompt.description || server.name }))
			];
			const empty = library.error ? i18n.t('prompts.failed', { error: library.error }) : trigger.query ? i18n.t('slash.none', { query: trigger.query }) : i18n.t('slash.empty');
			const more = ownPrompts.length - prompts.own.length;
			// The small window has no library, only its prompts.
			const footer = compact ? undefined : { icon: 'book' as const, text: more ? i18n.t('slash.more', { count: more }) : i18n.t('slash.library') };
			return { title: i18n.t('slash.title'), items, empty, footer };
		}
		if (trigger?.kind === 'file') {
			const folder = found?.folder ?? null;
			const items: Suggestion[] = matches.map((file) => ({ id: file.path, name: file.name, tag: i18n.t(file.folder ? 'mention.folder' : 'mention.file'), detail: fullPath(file) }));
			const empty = searchError ? i18n.t('mention.failed', { error: searchError }) : !found ? i18n.t('mention.searching') : folder ? i18n.t('mention.none', { query: trigger.query }) : i18n.t('mention.noFolder');
			return { title: i18n.t(found?.default ? 'mention.titleDefault' : 'mention.title'), items, empty, footer: { icon: 'folder' as const, text: i18n.t(found && (!folder || found.default) ? 'mention.choose' : 'mention.change') } };
		}
		return null;
	});
	const empty = $derived(!chat.draftText.trim() && !chat.draftFiles.length);
	const canSend = $derived(!empty && preparing === 0);
	const recording = $derived(!compact && voice.phase !== 'idle');
	// The send button is a microphone while there is nothing to send (15.22).
	const micInSend = $derived(MIC_PLACE === 'send' && voice.settings.micButton && (voice.available || can.audio));
	const speaks = $derived(!compact && !writing && !recording && empty && !preparing && micInSend);
	// A recording has its own button that ends it.
	const micBeside = $derived(!compact && (recording || !micInSend));
	const sendButton = $derived.by((): { icon: 'stop' | 'mic' | 'up'; label: MessageKey } => {
		if (writing) return { icon: 'stop', label: running?.phase === 'compacting' ? 'compact.stop' : 'chat.stop' };
		if (speaks) return { icon: 'mic', label: 'chat.mic' };
		if (recording && !voice.message) return { icon: 'stop', label: 'voice.stop' };
		return { icon: 'up', label: recording ? 'voice.send' : 'chat.send' };
	});

	function grow() {
		if (!field) return;
		field.style.height = 'auto';
		field.style.height = `${Math.min(200, field.scrollHeight)}px`;
	}

	// A text that waited here from before gets its full height again.
	$effect(() => {
		if (field) untrack(grow);
	});

	// Every change of the height of the box, and its way from the middle of the screen to the bottom and back, is a movement. The
	// lines above and under the box go with its edges, and so do the ideas of a new conversation.
	let height: Growing | undefined;
	function around(): HTMLElement[] {
		const ideas = wrap?.parentElement?.querySelector<HTMLElement>(':scope > .new-ideas:not([inert])');
		return [...(box?.parentElement?.children ?? []), ideas].filter((node): node is HTMLElement => node instanceof HTMLElement && node !== box);
	}
	$effect(() => {
		if (!box) return;
		const motion = (height = growing(box, { edge: () => (centered ? 'top' : 'bottom'), around }));
		return () => motion.end();
	});
	$effect(() => {
		void centered;
		untrack(() => height?.moved());
	});
	// The screen calls it before the box goes to another place: when the box hears of it, what stood above it is already gone.
	export function hold() {
		height?.hold();
	}

	// The box takes the focus back at the end of an answer and after a stop (8.3.7). A summary of the conversation that starts
	// after the answer does not hold it.
	let wasRunning = false;
	let stopWaiting = () => {};
	$effect(() => {
		const now = writing && running?.phase !== 'compacting';
		untrack(() => {
			if (now) stopWaiting();
			else if (wasRunning) void tick().then(() => (stopWaiting = returnFocus()));
			wasRunning = now;
		});
	});
	onDestroy(() => stopWaiting());

	// One press anywhere in the box, its edges too, puts the focus in it. Buttons and chips keep their own press.
	function boxPress(event: MouseEvent) {
		if (event.button !== 0 || !(event.target instanceof Element)) return;
		if (event.target.closest('textarea, button, a, input, select, label, [role="button"], [role="option"], [role="listbox"], [role="menuitem"], [tabindex]')) return;
		event.preventDefault();
		field?.focus();
	}

	// A prompt that the library sends here.
	$effect(() => {
		const text = chat.incomingText;
		if (text === null || !field) return;
		chat.incomingText = null;
		untrack(() => insert(text));
	});

	// Files that another screen sends here, such as a resource of an MCP server.
	$effect(() => {
		if (!chat.incoming.length) return;
		const list = chat.incoming;
		chat.incoming = [];
		void addFiles(list);
	});

	function fullPath(file: WorkspaceFile): string {
		const folder = (found?.folder ?? '').replace(/[\\/]+$/, '');
		const separator = folder.includes('\\') ? '\\' : '/';
		return `${folder}${separator}${file.path.replaceAll('/', separator)}`;
	}

	function closeMenu() {
		trigger = null;
		searching?.abort();
	}

	// The answer shows its first words sooner when the code that draws them is already here.
	function typed() {
		void warmMarkdown();
		grow();
		suggest();
	}

	// Opens the menu while the words after "/" or "@" are typed, and closes it after them.
	function suggest() {
		const next = triggerAt(chat.draftText, field?.selectionStart ?? chat.draftText.length);
		if (!next) {
			closeMenu();
			return;
		}
		const same = trigger?.kind === next.kind;
		if (!same || trigger?.query !== next.query) selected = 0;
		trigger = next;
		if (next.kind === 'file') void search(next.query);
		else if (!same) {
			void library.load();
			if (tools.settings.behavior.mcp && !tools.servers.length) tools.connect().catch(() => undefined);
		}
	}

	async function search(query: string) {
		searching?.abort();
		const controller = new AbortController();
		searching = controller;
		try {
			const result = await api.findWorkspaceFiles(query, controller.signal);
			if (controller.signal.aborted) return;
			found = result;
			searchError = '';
		} catch (reason) {
			if (!controller.signal.aborted) searchError = reason instanceof Error ? reason.message : String(reason);
		}
	}

	function put(value: string) {
		if (!trigger) return;
		const next = replaceTrigger(chat.draftText, trigger, value);
		chat.draftText = next.text;
		queueMicrotask(() => {
			grow();
			field?.focus();
			field?.setSelectionRange(next.caret, next.caret);
		});
	}

	function choose(index: number) {
		const opened = trigger;
		if (opened?.kind === 'file') {
			const file = matches[index];
			if (file) {
				put(`@${tools.settings.folder.full_path ? fullPath(file) : file.path}`);
				void attachWorkspace(file);
			} else {
				void goto('#/tools/builtin');
			}
		} else if (opened) {
			const own = prompts.own[index];
			const item = prompts.server[index - prompts.own.length];
			if (own) {
				if (variablesOf(own.text).length) fillingOwn = own;
				else replaceWith(own.text);
			} else if (!item) {
				chat.draftText = '';
				void goto(chatPlaces.prompts.href);
			} else if (item.prompt.arguments?.length) {
				filling = item;
			} else {
				void insertPrompt(item, {});
			}
		}
		closeMenu();
	}

	// The words stay in the message, and the file itself goes with it: its text, or the list of what a folder holds.
	async function attachWorkspace(file: WorkspaceFile) {
		preparing += 1;
		try {
			if (file.folder) {
				const inside = (await api.findWorkspaceFiles(`${file.path}/`)).files.map((item) => item.path);
				await addFiles([new File([inside.join('\n') || '(empty)'], listingName(file.name), { type: 'text/plain' })]);
			} else {
				const blob = await api.readWorkspaceFile(file.path);
				await addFiles([new File([blob], file.path, { type: blob.type === 'application/octet-stream' ? '' : blob.type })]);
			}
		} catch (reason) {
			toast.show(i18n.t('chat.fileFailed', { name: file.name, error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			preparing -= 1;
		}
	}

	async function insertPrompt(chosen: ServerPrompt, values: Record<string, string>) {
		filling = null;
		try {
			const { messages } = await api.getMcpPrompt(chosen.server.id, chosen.prompt.name, values);
			const content = promptContent(messages, chosen.prompt.name);
			fill(content.text);
			if (content.files.length) void addFiles(content.files);
		} catch (reason) {
			toast.show(i18n.t('slash.failed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		}
	}

	// "@" from the attach menu, as if it was typed.
	function mention() {
		const at = field?.selectionStart ?? chat.draftText.length;
		const before = chat.draftText.slice(0, at);
		const sign = !before || /\s$/.test(before) ? '@' : ' @';
		chat.draftText = before + sign + chat.draftText.slice(at);
		setTimeout(() => {
			field?.focus();
			field?.setSelectionRange(at + sign.length, at + sign.length);
			grow();
			suggest();
		});
	}

	// The keys of the menu, before the keys of the box.
	function menuKey(event: KeyboardEvent): boolean {
		if (!menu || event.isComposing) return false;
		const count = menu.items.length + (menu.footer ? 1 : 0);
		if (count === 0 && event.key !== 'Escape') return false;
		if (event.key === 'ArrowDown') selected = (selected + 1) % count;
		else if (event.key === 'ArrowUp') selected = (selected - 1 + count) % count;
		else if (event.key === 'Enter' || event.key === 'Tab') choose(selected);
		else if (event.key === 'Escape') closeMenu();
		else return false;
		event.preventDefault();
		event.stopPropagation();
		return true;
	}

	// Files from the picker, a paste or a drop. Each one is checked, read and stored before it shows.
	export async function addFiles(list: Iterable<File>) {
		for (const file of list) {
			preparing += 1;
			try {
				const { prepareFile } = await import('./files');
				const result = await prepareFile(file, settings, can, (blob, name) => api.uploadAttachment(blob, name));
				if ('attachment' in result) chat.draftFiles = [...chat.draftFiles, result.attachment];
				else toast.show(i18n.t(problemText[result.problem], { name: result.name }), { tone: 'error' });
			} catch (reason) {
				toast.show(i18n.t('chat.fileFailed', { name: file.name, error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
			} finally {
				preparing -= 1;
			}
		}
		field?.focus();
	}

	// The microphone: one press opens it and the next one ends the recording. Without a speech model a window offers one.
	async function speak() {
		if (voice.phase === 'recording') return finishSpeaking(false);
		if (voice.phase !== 'idle') return;
		if (!voice.ready && !voice.asMessage(can.audio)) {
			if (voice.available) speechOpen = true;
			else toast.show(i18n.t('voice.unavailable'), { tone: 'error' });
			return;
		}
		closeMenu();
		try {
			await voice.start(can.audio, speakingEnds);
		} catch (reason) {
			toast.show(i18n.t(voiceProblem(reason)), { tone: 'error' });
		}
	}

	function speakingEnds(why: EndReason, reason: unknown = null) {
		if (why === 'failed') {
			voice.cancel();
			toast.show(i18n.t(voiceProblem(reason)), { tone: 'error' });
			return;
		}
		toast.show(i18n.t(why === 'limit' ? 'voice.limit' : 'voice.unplugged'));
		void finishSpeaking(false);
	}

	// Speech becomes text in the box, or a voice message next to the attached files.
	async function finishSpeaking(andSend: boolean) {
		try {
			const result = await voice.finish();
			if (!result) return;
			if (result.kind === 'text') {
				dictated(result.text);
				if (result.tooLong) toast.show(i18n.t('voice.tooLong'));
				return;
			}
			preparing += 1;
			try {
				const stored = await api.uploadAttachment(result.sound, VOICE_FILE);
				chat.draftFiles = [...chat.draftFiles, { type: 'audio', name: VOICE_FILE, size: result.sound.size, mime: 'audio/wav', attachment: stored.id, seconds: Math.round(result.seconds), ...(result.transcript ? { transcript: result.transcript } : {}) }];
			} finally {
				preparing -= 1;
			}
			if (andSend && !writing) await send();
			else focusBox();
		} catch (reason) {
			toast.show(i18n.t(voiceProblem(reason)), { tone: 'error' });
			focusBox();
		}
	}

	function dictated(words: string) {
		const end = chat.draftText.length;
		const next = insertSpeech(chat.draftText, field?.selectionStart ?? end, field?.selectionEnd ?? end, words);
		chat.draftText = next.text;
		void tick().then(() => {
			grow();
			focusBox();
			field?.setSelectionRange(next.caret, next.caret);
		});
	}

	// Not from a window that opened over the chat meanwhile.
	function focusBox() {
		if (!document.activeElement?.closest('[role="dialog"]')) field?.focus();
	}

	function cancelSpeaking() {
		voice.cancel();
		field?.focus();
	}

	// Esc cancels the recording from every place of the chat, before it does anything else there.
	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !recording || scope.away || (event.target instanceof Element && event.target.closest('[role="dialog"]'))) return;
		event.preventDefault();
		event.stopPropagation();
		cancelSpeaking();
	}

	// Another screen opens: the microphone closes, and the words wait in the box.
	function endSpeaking() {
		if (compact) return;
		if (voice.phase === 'recording') void finishSpeaking(false);
		else if (voice.phase === 'starting') voice.cancel();
	}
	onDestroy(endSpeaking);
	$effect(() => {
		if (scope.away) untrack(endSpeaking);
	});

	function press() {
		if (writing) halt();
		else if (recording) void finishSpeaking(voice.message);
		else if (speaks) void speak();
		else void send();
	}

	function halt() {
		// The send and stop buttons give the focus back to the box.
		field?.focus();
		if (comparison) comparison.stop();
		else if (begun) chat.stop();
		else stopAsked = true;
	}

	async function send() {
		// A second press of Enter before the answer began is not a stop.
		if (sending && !begun) return;
		if (writing) return halt();
		field?.focus();
		if (!canSend) {
			field?.focus();
			return;
		}
		const wasNew = !chat.current;
		const message = chat.draftText;
		const extra = chat.draftFiles;
		sending = true;
		stopAsked = false;
		chat.draftText = '';
		chat.draftFiles = [];
		closeMenu();
		queueMicrotask(grow);
		let id: string | null = null;
		try {
			id = await (comparison ? comparison.send(message, extra) : chat.send(message, extra));
			if (id && stopAsked) chat.stop(id);
		} finally {
			sending = false;
		}
		if (!id) {
			// Nothing was sent (no model is loaded, or the model is missing): the text comes back to the box, without a movement.
			height?.still();
			chat.draftText = message;
			chat.draftFiles = extra;
			queueMicrotask(grow);
			return;
		}
		if (wasNew && !compact) void goto(`#/chat/${id}`, { replaceState: false });
	}

	function key(event: KeyboardEvent) {
		if (menuKey(event)) return;
		// Esc in the message box stops the answer that is being written.
		if (event.key === 'Escape' && writing) {
			event.preventDefault();
			halt();
			return;
		}
		if (event.key !== 'Enter' || event.isComposing) return;
		const ctrl = event.ctrlKey || event.metaKey;
		const sends = settings.sendKey === 'enter' ? !event.shiftKey && !ctrl : ctrl;
		if (!sends) return;
		event.preventDefault();
		if (recording) void finishSpeaking(voice.message);
		else void send();
	}

	function paste(event: ClipboardEvent) {
		const data = event.clipboardData;
		if (!data) return;
		const pastedFiles = [...data.files];
		if (pastedFiles.length > 0) {
			event.preventDefault();
			void addFiles(pastedFiles);
			return;
		}
		const value = data.getData('text/plain');
		const file = pasteAsFile(value, settings.pasteToFile, pastedName(++pasted));
		if (!file) return;
		event.preventDefault();
		toast.say(i18n.t('chat.pastedToast'));
		void addFiles([file]);
	}

	function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const list = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = '';
		void addFiles(list);
	}

	// The button that ends the thinking goes away with it, so the focus moves to the message box first.
	let ending = $state(false);
	$effect.pre(() => {
		if (running?.phase !== 'thinking' && document.activeElement?.closest('[data-end-thinking]')) focusComposer();
	});
	async function endThinking() {
		const target = running;
		if (ending) return;
		ending = true;
		try {
			if (!(await chat.endThinking()) && running === target && running?.phase === 'thinking') toast.show(i18n.t('chat.thinkingEndFailed'), { tone: 'error' });
		} finally {
			ending = false;
		}
	}

	// A prompt goes before the text that is already in the box, as a request comes before the text it is about. A variable
	// that has no value yet is selected, so typing fills it.
	function insert(text: string) {
		const rest = chat.draftText.trim() ? chat.draftText : '';
		const missing = firstVariable(text);
		chat.draftText = rest ? `${text}\n\n${rest}` : text;
		void tick().then(() => {
			grow();
			field?.focus();
			field?.setSelectionRange(missing?.from ?? text.length, missing?.to ?? text.length);
		});
	}

	// A form above the message box closed: the focus goes to the box.
	function toField(): boolean {
		field?.focus();
		return true;
	}

	// The prompt that was chosen after "/", in place of the sign and the words after it.
	function replaceWith(text: string) {
		fillingOwn = null;
		chat.draftText = '';
		insert(text);
	}

	// Ctrl+L and the suggestions of a new chat put text here.
	export function fill(value: string) {
		chat.draftText = value;
		queueMicrotask(() => {
			grow();
			field?.focus();
			field?.setSelectionRange(value.length, value.length);
		});
	}
</script>

<svelte:window onkeydowncapture={escape} />

<div class={['composer-wrap', compact && 'compact']} bind:this={wrap}>
	<div class="composer-inner">
		{#if !comparison}<GenStatus {running} model={chat.model} {last} />{/if}
		<!-- A press on the edges of the box is a mouse shortcut: the keyboard reaches the field with Tab. -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="composer" bind:this={box} onmousedown={boxPress}>
			{#if menu}<SuggestMenu id="{uid}-menu" title={menu.title} items={menu.items} footer={menu.footer} empty={menu.empty} {selected} onChoose={choose} />{/if}
			{#if chat.draftFiles.length || preparing}
				<div class="files" role="list" aria-label={i18n.t('chat.attachments')}>
					{#each chat.draftFiles as file, index (index)}
						<span role="listitem"><AttachmentChip {file} tile={TILE} onOpen={() => (chat.openFile = file)} onRemove={() => (chat.draftFiles = chat.draftFiles.filter((_, at) => at !== index))} /></span>
					{/each}
					{#if preparing}<span class="preparing" role="listitem"><span class="gen-dot" aria-hidden="true"></span>{i18n.t('chat.preparing')}</span>{/if}
				</div>
			{/if}
			<div class="box">
				<textarea bind:this={field} class={[LiveMarkdown && 'formatted']} bind:value={chat.draftText} rows="1" placeholder={comparison ? i18n.t('compare.placeholder') : project ? i18n.t('project.placeholder', { name: project.name }) : i18n.t('chat.placeholder')} aria-label={i18n.t('chat.composer')} data-composer aria-controls={menu ? `${uid}-menu` : undefined} aria-activedescendant={menu && (menu.items.length || menu.footer) ? `${uid}-menu-${selected}` : undefined} oninput={typed} onkeydown={key} onpaste={paste} onclick={() => trigger && suggest()} onblur={closeMenu}></textarea>
				{#if LiveMarkdown}<LiveMarkdown {field} text={chat.draftText} />{/if}
			</div>
			{#if recording}
				{#await import('$lib/features/voice/RecordingBar.svelte') then { default: RecordingBar }}<RecordingBar onCancel={cancelSpeaking} />{/await}
			{/if}
			<div class="composer-row" data-composer-row>
				<Menu label={i18n.t('chat.attach')} onCloseFocus={menuClosed}>
					{#snippet trigger({ props })}<IconButton {...props} icon="clip" label={i18n.t('chat.attach')} />{/snippet}
					<MenuItem icon="clip" onSelect={() => picker?.click()}>{i18n.t('chat.attachFile')}</MenuItem>
					<MenuItem icon="folder" hint="@" onSelect={mention}>{i18n.t('chat.attachMention')}</MenuItem>
					<LevelGate min="advanced"><MenuItem icon="plug" onSelect={() => setTimeout(() => (resources = true))}>{i18n.t('chat.attachMcp')}</MenuItem></LevelGate>
				</Menu>
				<input bind:this={picker} type="file" multiple hidden onchange={picked} />
				{#if !compact}
					<IconButton icon="book" label={i18n.t('chat.prompts')} onclick={() => void goto(chatPlaces.prompts.href)} />
					{#if !comparison && usesTools}<LevelGate min="advanced"><ToolsPopover /></LevelGate>{/if}
				{/if}
				{#if thinking}
					<!-- From the edge that stays in place, as the name of the level in the button changes its width. -->
					<Popover label={i18n.t('chat.reasoningMenu')} side="top" align="start" width={300} bind:open={depthOpen} onCloseFocus={menuClosed} onOpenFocus={() => depth?.focus()}>
						{#snippet trigger({ props })}<button {...props} class="chip"><Icon name="brain" /><span>{i18n.t('chat.reasoning', { value: reasoningName(thinking, i18n.t) })}</span></button>{/snippet}
						<div class="depth">
							<ReasoningSlider
								bind:this={depth}
								{settings}
								caps={reasoning}
								profile={reasoningProfile}
								saved={reasoningSaved}
								own={ownReasoning}
								started={chat.path.length > 0}
								onChange={(level) => chat.setConversationSettings({ reasoning: level })}
								onReset={() => void chat.resetConversationSettings(['reasoning'])}
							/>
						</div>
					</Popover>
				{/if}
				{#if running?.phase === 'thinking'}
					<IconButton icon="play" flip label={i18n.t('chat.thinkingEnd')} tip={i18n.t('chat.thinkingEndHint')} aria-disabled={ending} data-end-thinking onclick={() => void endThinking()} />
				{/if}
				<span class="spacer"></span>
				{#if !compact}
					{#if !comparison}<ContextRing {used} total={contextSize} />{/if}
					{#if micBeside}<IconButton icon="mic" label={i18n.t(recording ? 'voice.stop' : 'chat.mic')} pressed={recording} disabled={voice.phase === 'working'} data-mic onclick={() => void speak()} />{/if}
				{/if}
				<button class={['send-btn', writing && 'stop']} aria-label={i18n.t(sendButton.label)} {...tip(speaks ? i18n.t('chat.mic') : undefined)} onclick={press}>{#key sendButton.icon}<span class="glyph" in:swap out:swap><Icon name={sendButton.icon} /></span>{/key}</button>
			</div>
		</div>
		{#if !compact && !comparison && !chat.current}<div class="composer-hint"><Icon name="lock" />{i18n.t('chat.hint')}</div>{/if}
	</div>
</div>
<Late when={filling !== null} load={() => import('./PromptValues.svelte')}>
	{#snippet children({ default: PromptValues })}<PromptValues chosen={filling} anchor={box} onClose={() => (filling = null)} onInsert={(chosen, values) => void insertPrompt(chosen, values)} onCloseFocus={toField} />{/snippet}
</Late>
<Late when={fillingOwn !== null} load={() => import('$lib/features/prompts/PromptFill.svelte')}>
	{#snippet children({ default: PromptFill })}<PromptFill prompt={fillingOwn} anchor={box} side="top" onClose={() => (fillingOwn = null)} onInsert={replaceWith} onCloseFocus={toField} />{/snippet}
</Late>
<Late when={speechOpen && !compact} load={() => import('$lib/features/voice/SpeechDialog.svelte')}>
	{#snippet children({ default: SpeechDialog })}<SpeechDialog bind:open={speechOpen} onStart={() => void speak()} onCloseFocus={toField} />{/snippet}
</Late>
<Late when={resources} load={() => import('$lib/features/tools/ResourcePicker.svelte')}>
	{#snippet children({ default: ResourcePicker })}<ResourcePicker open={resources} anchor={box} side="top" onOpenChange={(value) => (resources = value)} onCloseFocus={toField} />{/snippet}
</Late>

<style>
	/* It goes on under the list of conversations, as the messages do (ChatScreen). */
	.composer-wrap { --pad: 24px; flex: none; padding: 6px var(--pad) 14px; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: calc(var(--pad) + var(--list-now)); }
	.composer-wrap.compact { --pad: 12px; padding-block: 4px 12px; }
	.composer-inner { max-width: var(--read-w); margin: 0 auto; }
	.composer { --edge: var(--control-border); --glow: none; position: relative; background: var(--surface); border: 1px solid var(--edge); border-radius: var(--r-composer); box-shadow: var(--glow); padding: 10px 10px 8px; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.composer:focus-within { --edge: var(--accent); --glow: 0 0 0 3px var(--accent-soft); }
	/* While its height changes, a layer behind its parts draws the box and stretches (growing.ts). */
	.composer[data-growing] { isolation: isolate; background: none; border-color: transparent; box-shadow: none; transition: none; }
	.composer[data-growing]::before { content: ''; position: absolute; z-index: -1; inset: -1px; background: var(--surface); border: 1px solid var(--edge); border-radius: inherit; --corner: inherit; box-shadow: var(--glow); }
	.composer textarea { display: block; width: 100%; min-height: 30px; max-height: 200px; resize: none; border: 0; outline: 0; background: transparent; padding: 4px 10px; font-size: 16px; line-height: 1.6; }
	.box { position: relative; }
	/* The formatted lines show in its place; the cursor and the selection stay. */
	.composer textarea.formatted { color: transparent; caret-color: var(--text); }
	.box:has(:global(.live[data-selecting])) textarea.formatted { color: var(--text); }
	@media (forced-colors: active) {
		.composer textarea.formatted { color: FieldText; caret-color: FieldText; }
	}
	.composer textarea::placeholder { color: var(--text-2); }
	/* Three rows of pictures at the most, and then it scrolls. */
	.files { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 6px; max-height: min(306px, 40vh); overflow-y: auto; padding: 4px 4px 8px; }
	.preparing { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--text-2); padding-inline: 6px; }
	.composer-row { container: message-row / inline-size; display: flex; align-items: center; gap: 6px; margin-top: 4px; }
	.depth { padding: 8px 10px 6px; }
	.chip { display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: var(--h-s); padding-inline: 10px; border-radius: 999px; --corner: round; font-size: 13px; color: var(--text-2); border: 1px solid transparent; transition: background var(--m-fast), color var(--m-fast); background: var(--fill); }
	.chip:hover { background: var(--btn-hover); color: var(--text); }
	.chip :global(svg.i) { width: 15px; height: 15px; }
	/* One line also in a narrow message box. */
	.chip span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	/* A narrow box beside the settings (ChatScreen): the icons stay, and a screen reader still has the words. */
	@container message-row (max-width: 338px) {
		.composer-row :global(.chip > span) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
	}
	.spacer { flex: 1; }
	.composer-row :global([data-mic][aria-pressed='true']) { background: var(--danger-soft); color: var(--danger); }
	.send-btn { flex: none; width: var(--h-l); height: var(--h-l); border-radius: 50%; --corner: round; background: var(--strong); color: var(--on-strong); display: grid; place-items: center; transition: background var(--m-fast) var(--ease), transform var(--m-fast) var(--ease); }
	.send-btn:hover { background: var(--strong-hover); }
	.send-btn:active { transform: scale(.94); }
	/* An icon that moves is a picture on whole pixels, and one that rests is drawn where it falls. So the button has a picture of its
	   own, and the icon stands in it on a whole pixel in every scale of Windows: it does not move when its motion ends. */
	.send-btn { will-change: transform; width: var(--h-l); height: var(--h-l); background: var(--strong); color: var(--on-strong); }
	.glyph { grid-area: 1 / 1; display: grid; place-items: center; width: 24px; height: 24px; }
	/* About half of the button, so the arrow and the stop square are clear (8.3.6). */
	.send-btn :global(svg.i) { width: 22px; height: 22px; stroke-width: 2; }
	.composer-hint { text-align: center; font-size: 12px; color: var(--text-2); margin-top: 8px; display: flex; align-items: center; justify-content: center; gap: 6px; }
	.composer-hint :global(svg.i) { width: 13px; height: 13px; }
	/* A short window (200% zoom): the conversation keeps more room, and the same note is in Settings > Privacy. */
	@media (max-height: 560px) { .composer-hint { display: none; } .composer-wrap { padding-block: 4px 10px; } }
</style>
