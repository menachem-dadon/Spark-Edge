// The chat of the new UI: the list of conversations, the open conversation, and the answers being written.
// Conversations live on the manager; this store keeps the open ones, saves every change with its revision,
// and comes back to an answer that was still being written when the window reloaded. An answer can use tools: the model asks
// for them, the results go back to it, and it goes on writing (tool-run.ts runs one call).
import { canHear, canSee, isLoaded, runtimeStatus } from '$lib/features/models/model-info';
import { activeModel, type ActiveModel } from './active-model';
import { StarterDeck } from './starters';
import { getContext, setContext } from 'svelte';
import { api, ApiError, attachmentUrl } from '$lib/api/client';
import { COPIED_MS } from '$lib/design-system/copied.svelte';
import { allTools, canAlwaysAllow, folderGroup, globalSources, sourceOf, sourceOff, toolsFor } from '$lib/features/tools/catalog';
import { conversationOff, FOLLOW_GLOBAL_KEY, readToolSettings } from '$lib/features/tools/settings';
import type { ToolEntry } from '$lib/features/tools/types';
import { spoken } from '$lib/features/voice/message';
import type { ToolsStore } from '$lib/features/tools/tools.svelte';
import type { LiveState } from '$lib/state/live.svelte';
import { firstOr } from '$lib/state/first-answers';
import { saveUi } from '$lib/state/save-ui';
import * as engine from './engine';
import type { ProjectStore } from '$lib/features/projects/projects.svelte';
import { endsAtContext } from './compaction';
import { byReason, checkFits, compactAgain, CONTEXT_CODE, ContextError, reasonOf, SummaryError, surelyShort, whenFull, type CompactWork, type ContextReason, type Outcome } from './compactor';
import { branchOf, copyOf, type NewConversation } from './copies';
import { ArtifactView } from './artifact-view.svelte';
import { FindState } from './find.svelte';
import type { OldData, PendingFile } from './import';
import { hasOldDatabase, OLD_SETTINGS_KEY } from './old-ui';
import { buildPreEncode, buildRequest } from './request';
import { loadMarkdown, markdownNow, readyToDraw } from './markdown-library';
import { isOldContext, messageMeta, sparkInstructions } from './message-meta';
import { ReasoningTimer, reasoningRequest } from './reasoning';
import type { SamplingStore } from '$lib/features/sampling/sampling.svelte';
import { activeProfile, PROFILE_KEY, requestSampling, samplingKeys, samplingOf, type SamplingValues } from '$lib/features/sampling/values';
import { chatDefaults, effectiveSettings, importOldSettings, readSettings, type ChatSettings, type ConversationKey } from './settings';
import { applyEvent, driveBytes, measureDrive, newRunning, type Running } from './running';
import { CompareStore } from './compare.svelte';
import { COMPARE_KEY } from './comparison';
import { readChat, readSse, textChunks, type StreamEvent } from './stream';
import { argumentsOf, infoOf, isOpen, longestResult, notRun, resultsAfter, runCall, withIds, type ToolKit } from './tool-run';
import { helperTitleBody, ownTitleBody, titlePrompt, writeTitle } from './title';
import { appendMessage, leafOf, newId, pathTo, openingWords, switchVersion, titleFrom } from './tree';
import type { Attachment, CallState, ChatMessage, Conversation, ConversationSummary } from './types';

export type { Phase, Running } from './running';

export type Decision = 'yes' | 'always' | 'no';

// What an answer does next: ask the model, read again an answer the engine already writes, or go on with its tools.
type Step = { kind: 'write'; message: string; continueLast: boolean } | { kind: 'replay'; message: string; stream: string; kept: number; started: number } | { kind: 'tools'; message: string };

// Something to tell the user that does not stop the work.
export type Notice = { kind: 'otherWindow' } | { kind: 'approval'; conversation: string; name: string } | { kind: 'alwaysFailed'; error: string } | { kind: 'compactFailed'; reason?: SummaryError['reason']; error: string };

// What came out of a summary that the user asked for. short: nothing to summarize yet. model: no model is loaded.
export type CompactResult = { kind: 'done'; before: number; after: number } | Exclude<Outcome, { kind: 'summary' }> | { kind: 'busy' | 'model' | 'stopped' } | { kind: 'failed'; reason?: SummaryError['reason']; error: string };

export interface ChatError {
	kind: 'engine' | 'unavailable' | 'save' | 'import' | 'context';
	message: string;
	code?: string;
	model?: string;
	// What fills the context (kind: context).
	reason?: ContextReason;
}

// The error of a message that did not fit in the context. The dialog explains it in the language of the user.
export const CONTEXT_FULL = 'The request does not fit in the context of the model.';

export interface ImportResult {
	conversations: number;
	messages: number;
	expectedConversations: number;
	expectedMessages: number;
	failed: number;
	// Messages written in the old UI after the first import, added to their conversations here.
	added?: number;
	// The folder of the copy of the old conversations that was made before the import.
	backup?: string;
	version?: number;
}

// 2: wave UI-9. A copy of the old conversations first, and the messages written in the old UI since the first import are added.
const IMPORT_VERSION = 2;
// Each file of the copy stays well under the 64 MiB that the manager takes in one request.
const BACKUP_PART_BYTES = 48 * 1024 * 1024;

// What shows over the whole window: a page or a diagram.
export type Viewer = { kind: 'html'; code: string; online?: boolean; title?: string } | { kind: 'diagram'; svg: string; title?: string };

export interface Draft {
	settings: Record<string, unknown>;
	// The project that the new conversation starts in.
	project?: string;
}

// The model of the next answer. load: it is the default model of the settings, which loads now because nothing else is loaded.
interface Target {
	model: string;
	load: boolean;
}

// Tools that waited longer than this when the window closed are not started by themselves in the next one.
const RESUME_TOOLS_MS = 10 * 60_000;

// Parameters. A smaller model gets no time and no instructions of the app, unless the settings of the model say so.
const SMALLEST_WITH_CONTEXT = 500_000_000;

const SAVE_KEYS = ['name', 'created_at', 'updated_at', 'pinned', 'model', 'settings', 'current', 'messages'] as const;

function payload(conversation: Conversation): Omit<Conversation, 'revision'> {
	const result: Record<string, unknown> = { id: conversation.id };
	for (const key of SAVE_KEYS) result[key] = $state.snapshot(conversation[key]);
	if (conversation.forked_from) result.forked_from = conversation.forked_from;
	if (conversation.project) result.project = conversation.project;
	return result as unknown as Omit<Conversation, 'revision'>;
}

function summaryProblem(reason: unknown): { reason?: SummaryError['reason']; error: string } {
	return { ...(reason instanceof SummaryError ? { reason: reason.reason } : {}), error: reason instanceof Error ? reason.message : String(reason) };
}

function reactive<T>(value: T): T {
	const state = $state(value);
	return state;
}

export class ChatStore {
	readonly starters: StarterDeck;
	starterRevision = $state(0);
	// The question that just left the message box, until the list shows how it goes to its place.
	sent = '';
	list = $state<ConversationSummary[]>([]);
	listLoaded = $state(false);
	current = $state<Conversation | null>(null);
	draft = $state<Draft>({ settings: {} });
	// The text and the files in the message box. They wait here while another screen is open.
	draftText = $state('');
	draftFiles = $state<Attachment[]>([]);
	// The last model that the user chose, or wrote to, in this window, and one whose load was asked a moment ago.
	chosen = $state('');
	asked = $state('');
	// The model that this window unloads now: nothing new goes to it.
	unloading = $state('');
	running = $state<Record<string, Running>>({});
	error = $state<ChatError | null>(null);
	importing = $state(false);
	imported = $state<ImportResult | null>(null);
	// The model picker at the top of the chat is open (a dialog can open it to choose another model).
	pickerOpen = $state(false);
	// A message waits for a model, so the picker says what to do when it opens.
	needsModel = $state<false | 'message' | 'compact'>(false);
	// Conversations open as tabs above the chat (2.5), newest last.
	tabs = $state<string[]>([]);
	// The recycle bin, the last deleted first.
	trash = $state<ConversationSummary[]>([]);
	// The settings of the conversation and the list of conversations (2.4), at its two sides. The preferences keep how the user
	// left them (ChatScreen).
	inspectorOpen = $state(false);
	listOpen = $state(true);
	// The message that was copied a moment ago: its copy button shows a check mark instead of a notice over the screen.
	copied = $state('');
	#copiedTimer: ReturnType<typeof setTimeout> | undefined;
	viewer = $state<Viewer | null>(null);
	// The attached file that shows beside the conversation.
	openFile = $state.raw<Attachment | null>(null);
	listError = $state<string | null>(null);
	notice = $state<Notice | null>(null);
	// Files that another screen sends to the message box, such as a resource of an MCP server.
	incoming = $state<File[]>([]);
	// A prompt that the library sends to the message box.
	incomingText = $state<string | null>(null);
	// The words of the search window that show in the open conversation.
	readonly find = new FindState();
	// What the model made in the open conversation, and the one of it that shows beside it.
	readonly artifacts = new ArtifactView(() => this.path);
	// One question to two models (compare.svelte.ts).
	readonly compare = new CompareStore(this);
	readonly #cache = new Map<string, Conversation>();
	readonly #saving = new Map<string, Promise<void>>();
	readonly #files = new Map<string, Promise<string>>();
	// The conversations this window writes to, and the cards that wait for the user.
	readonly #claims = new Set<string>();
	readonly #waiting = new Map<string, () => void>();
	readonly #limits = new Map<string, (decision: 'more' | 'answer') => void>();
	readonly #removed = new Set<string>();
	#preEncode: AbortController | null = null;
	#asking: Promise<unknown> | null = null;
	// Grows with each load that is asked or stopped, so an earlier one knows that it is not the choice any more.
	#turn = 0;
	// The titles and the reading ahead that this window asked for, with the model that does them.
	readonly #background = new Map<AbortController, string>();
	#listRevision = -1;
	// The read of the list that runs now, and the live revision it began with, so the same list is not asked for twice.
	#reading: { revision: number; done: Promise<void> } | null = null;
	// The conversation that opens now. Another choice meanwhile takes its place.
	#opening = '';
	#started = false;
	#leaving = false;
	#resumed = false;
	// The conversations whose answer is taken up again now, and those that are read from the manager now.
	#resuming = new Set<string>();
	#loading = new Map<string, Promise<Conversation>>();
	#reasoningTimers = new Map<string, ReasoningTimer>();

	constructor(
		readonly live: LiveState,
		readonly tools: ToolsStore,
		readonly storage: Storage | undefined = globalThis.localStorage,
		readonly projects?: ProjectStore,
		readonly sampling?: SamplingStore
	) {
		this.starters = new StarterDeck(storage);
		globalThis.addEventListener?.('beforeunload', () => (this.#leaving = true));
	}

	// The defaults of Settings > Chat, kept by the manager with the UI preferences.
	get defaults(): ChatSettings {
		return readSettings(this.live.ui?.values.chat);
	}

	// The settings of the open conversation, or of the new chat.
	get settings(): ChatSettings {
		return effectiveSettings(this.current ? { ...this.defaults, reasoning: 'model' } : this.defaults, this.overrides, this.#samplingOf(this.overrides, this.model || this.standby));
	}

	// What the open conversation, or the new chat, changed for itself.
	get overrides(): Record<string, unknown> {
		return this.current?.settings ?? this.draft.settings;
	}

	#samplingOf(overrides: Record<string, unknown>, id: string): SamplingValues {
		const model = this.live.library?.models.find((item) => item.id === id);
		return requestSampling(activeProfile(overrides[PROFILE_KEY], model, this.sampling ?? { profiles: [], models: {} }), samplingOf(overrides), model);
	}

	// The settings of an answer. Two models of a comparison can have different sampling profiles.
	#settingsOf(conversation: Conversation, model: string, defaults: ChatSettings = { ...this.defaults, reasoning: 'model' }): ChatSettings {
		return effectiveSettings(defaults, conversation.settings, this.#samplingOf(conversation.settings, model));
	}

	async saveDefaults(patch: Partial<ChatSettings>): Promise<void> {
		await saveUi(this.live, ({ chat: stored }) => {
			const base = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
			const next: Record<string, unknown> = { ...base, ...patch };
			for (const [key, value] of Object.entries(next)) if (value === chatDefaults[key as keyof ChatSettings]) delete next[key];
			return { chat: next };
		});
	}

	// A model that only compares texts, for the API. It never answers in a chat.
	#silent(id: string): boolean {
		return Boolean(id && this.live.library?.models.find((item) => item.id === id)?.purpose);
	}

	// The model that answers in this window, by what the engine reports.
	get active(): ActiveModel {
		return activeModel({
			known: this.live.modelsKnown,
			models: this.live.models.filter((model) => !this.#silent(model.id)),
			asked: this.#silent(this.asked) ? '' : this.asked,
			chosen: this.chosen,
			conversation: this.current?.model ?? '',
			helper: this.live.status?.config?.background_model ?? '',
			reloading: this.live.status?.reloading ?? ''
		});
	}

	// Empty when no model is loaded.
	get model(): string {
		return this.active.id;
	}

	// The default model of the settings, while nothing is loaded: the only model that a message loads by itself.
	get standby(): string {
		const id = this.live.application?.default_model ?? '';
		return id && this.active.state === 'none' && this.#available(id) ? id : '';
	}

	// Loads a model that the user chose. The picker shows it from the press on; a load that is refused shows again what is loaded.
	// Another model that still loads stops first, also when both have room. False when a newer choice took its place.
	async load(model: string, replace = false): Promise<boolean> {
		const turn = ++this.#turn;
		const { id, state } = this.active;
		const other = state === 'loading' && id !== model && id !== this.live.status?.config?.background_model ? id : '';
		const before = this.#asking;
		const asking = (async () => {
			if (other) await this.#stopLoad(other, before);
			if (turn === this.#turn) await api.loadModel(model, replace);
		})();
		this.#asking = asking;
		this.asked = model;
		try {
			await asking;
			if (turn !== this.#turn) return false;
			this.live.markModel(model, 'loading');
			if (model !== this.live.status?.config?.background_model && !this.#silent(model)) this.chosen = model;
			return true;
		} catch (reason) {
			if (turn !== this.#turn) return false;
			throw reason;
		} finally {
			if (turn === this.#turn) {
				this.#asking = null;
				this.asked = '';
			}
		}
	}

	// The answers go to a model that runs already. A load of another one, that this window waited for, stops.
	choose(model: string): void {
		const { id, state } = this.active;
		const before = this.#asking;
		this.chosen = model;
		if (state !== 'loading' || id === model || id === this.live.status?.config?.background_model) return;
		this.#turn++;
		this.#asking = null;
		this.asked = '';
		void this.#stopLoad(id, before);
	}

	async #stopLoad(model: string, asking: Promise<unknown> | null): Promise<void> {
		this.stopModel(model);
		// The stop goes after the load that it ends, never before it.
		await asking?.catch(() => undefined);
		try {
			await api.unloadModel(model, { wait: true });
			this.live.markModel(model, 'unloaded');
		} catch {
			// An agent or a program waits for this model. The load of the new one goes on, and asks when it needs the place.
		}
	}

	// The user unloads a model, or stops its load. A load that was asked a moment ago arrives first, and is not the choice any more.
	async dropLoad(model: string): Promise<void> {
		if (this.asked !== model) return;
		this.#turn++;
		await this.#asking?.catch(() => undefined);
	}

	// Ends everything that this window asks of a model. The answers keep the text written so far.
	stopModel(model: string): void {
		for (const [id, running] of Object.entries(this.running)) if (running.model === model && !running.watching) this.stop(id, true);
		for (const [controller, used] of this.#background) if (used === model) controller.abort();
		this.compare.stopModel(model);
	}

	// Opens the picker for a message that has no model to go to.
	askForModel(why: 'message' | 'compact' = 'message'): void {
		this.needsModel = why;
		this.pickerOpen = true;
	}

	// Where the next answer goes. Nothing loads behind the back of the user: without a loaded model, only the default model of
	// the settings loads, and without one the picker opens. null: nothing is sent.
	#target(why: 'message' | 'compact' = 'message'): Target | null {
		const { id, state } = this.active;
		if (state === 'unknown' || (id && id === this.unloading)) return null;
		if (id) return { model: id, load: false };
		if (this.standby) return { model: this.standby, load: true };
		this.askForModel(why);
		return null;
	}

	#runs(model: string): boolean {
		const status = runtimeStatus(this.live.models, model);
		return isLoaded(status) || status === 'loading' || (model !== '' && model === this.live.status?.reloading);
	}

	isRunning(id: string | undefined): boolean {
		return id !== undefined && (id in this.running || this.compare.isRunning(id));
	}

	// The list, newest first. Called again when another window changes a conversation.
	refresh(): Promise<void> {
		const revision = this.live.conversations;
		const done = this.#readList(revision).finally(() => {
			if (this.#reading?.done === done) this.#reading = null;
		});
		this.#reading = { revision, done };
		return done;
	}

	async #readList(revision: number): Promise<void> {
		let result;
		try {
			const [live, trash] = await Promise.all([firstOr('conversations'), firstOr('trash')]);
			result = live;
			this.trash = trash.conversations;
			this.listError = null;
		} catch (reason) {
			this.listError = reason instanceof Error ? reason.message : String(reason);
			return;
		}
		this.list = result.conversations;
		this.listLoaded = true;
		// The first list can be here before the live revision is.
		this.#listRevision = result.revision ?? revision;
		// Conversations kept from before that another window changed or deleted are read again when opened.
		for (const [id, kept] of this.#cache) {
			if (id === this.current?.id || this.isRunning(id)) continue;
			const summary = result.conversations.find((item) => item.id === id);
			if (!summary || summary.revision > kept.revision) this.#cache.delete(id);
		}
		const open = this.current;
		if (open && !this.isRunning(open.id)) {
			const summary = result.conversations.find((item) => item.id === open.id);
			if (!summary) {
				// Deleted in another window.
				this.#cache.delete(open.id);
				if (this.current?.id === open.id) this.current = null;
			} else if (summary.revision > open.revision) {
				await this.#reload(open.id);
			}
		}
	}

	// The first time the chat opens: the list, the answers that were writing before the window reloaded,
	// and the one-time import from the old UI. Call when the UI preferences have arrived (the import flag is there).
	async start(): Promise<void> {
		if (this.#started) return;
		this.#started = true;
		await this.sync();
		await this.resume();
		await this.importOld();
	}

	// A window that opened on another screen goes on with the answers that were writing before it.
	async startPending(): Promise<void> {
		if (engine.pendingAnswers(this.storage).length > 0) await this.start();
	}

	// Reads the list again when the live revision moved past the one this window read.
	async sync(): Promise<void> {
		const revision = this.live.conversations;
		if (revision === this.#listRevision) return;
		if (this.#reading?.revision === revision) return this.#reading.done;
		await this.refresh();
	}

	async #reload(id: string): Promise<Conversation> {
		const fresh = reactive(await api.getConversation(id));
		this.#cache.set(id, fresh);
		if (this.current?.id === id) this.current = fresh;
		return fresh;
	}

	// One object for a conversation, also when two parts ask for it at the same moment: an answer writes into the one that shows.
	#loaded(id: string): Promise<Conversation> {
		const kept = this.#cache.get(id);
		if (kept) return Promise.resolve(kept);
		const reading = this.#loading.get(id) ?? this.#reload(id).finally(() => this.#loading.delete(id));
		this.#loading.set(id, reading);
		return reading;
	}

	async open(id: string): Promise<boolean> {
		if (this.find.conversation !== id) this.find.close();
		this.#opening = id;
		let conversation = this.#cache.get(id);
		if (!conversation || !markdownNow()) {
			// The messages show with their text in the first picture, so what draws them loads together with them.
			const drawing = loadMarkdown().catch(() => undefined);
			try {
				conversation ??= await this.#loaded(id);
			} catch (reason) {
				if (reason instanceof ApiError && reason.status === 404) return false;
				throw reason;
			}
			await drawing;
		}
		const { messages, current } = conversation;
		await readyToDraw(() => pathTo(messages, current).map((message) => message.content));
		// The user went on to another place meanwhile.
		if (this.#opening !== id) return true;
		this.compare.forgetNew();
		this.current = conversation;
		if (!this.tabs.includes(id)) this.tabs = [...this.tabs, id].slice(-6);
		void this.#follow(id);
		void this.compare.resume();
		return true;
	}

	// Another window may write the answer of this conversation now, such as the small window of a quick question.
	async #follow(id: string): Promise<void> {
		// The first look at the answers of other windows is in resume.
		if (!this.#resumed || this.#busy(id)) return;
		const answer = engine.pendingAnswers(this.storage).find((item) => item.conversation === id);
		if (!answer) return;
		const sessions = answer.tools ? [] : await engine.lookupStreams([id]).catch(() => []);
		if (!this.#busy(id)) await this.#resumeOne(answer, sessions[0]?.conversation_id ?? null);
	}

	closeTab(id: string): string | null {
		const index = this.tabs.indexOf(id);
		this.tabs = this.tabs.filter((item) => item !== id);
		return this.tabs[Math.max(0, index - 1)] ?? null;
	}

	// The user puts a tab in another place. The order stays until the window closes, as the tabs do.
	moveTab(from: number, to: number): void {
		const tabs = [...this.tabs];
		tabs.splice(to, 0, ...tabs.splice(from, 1));
		this.tabs = tabs;
	}

	markCopied(id: string): void {
		clearTimeout(this.#copiedTimer);
		this.copied = id;
		this.#copiedTimer = setTimeout(() => (this.copied = ''), COPIED_MS);
	}

	startNew(): void {
		this.compare.forgetNew();
		this.find.close();
		this.starters.reset();
		this.starterRevision++;
		this.close();
		this.draft = { settings: {} };
	}

	// A new conversation in a project. The model of the project answers when it runs already; it never loads by itself.
	startIn(project: string): void {
		this.startNew();
		this.draft.project = project;
		void this.projects?.load().then(() => {
			const model = this.projects?.find(project)?.model ?? '';
			if (this.draft.project === project && !this.current && model && isLoaded(runtimeStatus(this.live.models, model))) this.choose(model);
		});
	}

	// The current conversation stays in memory when the screen shows the new chat, so its answer keeps writing.
	close(): void {
		this.#opening = '';
		this.current = null;
	}

	// The conversation of a first message, open and empty. A comparison takes it before it shows.
	async create(name: string, model: string, settings: Record<string, unknown> = {}, take?: (conversation: Conversation) => void): Promise<Conversation> {
		const conversation = await this.#make(name, model, settings);
		take?.(conversation);
		this.#enter(conversation);
		return conversation;
	}

	async #make(name: string, model: string, settings: Record<string, unknown> = {}): Promise<Conversation> {
		const created = await api.createConversation({ name, model, settings: { reasoning: this.defaults.reasoning, ...$state.snapshot(this.draft.settings), ...settings }, messages: [], current: null, ...(this.draft.project ? { project: this.draft.project } : {}) });
		const conversation = reactive(created);
		this.#cache.set(created.id, conversation);
		return conversation;
	}

	// The new conversation takes the place of the empty one on the screen.
	#enter(conversation: Conversation): void {
		this.#opening = '';
		this.current = conversation;
		this.tabs = [...this.tabs, conversation.id].slice(-6);
		this.starters.reset();
		this.starterRevision++;
		this.draft = { settings: {} };
	}

	// Sends a message: creates the conversation when it is new, adds the message and an empty answer, and writes it.
	async send(text: string, extra: Attachment[] = []): Promise<string | null> {
		const content = text.trim();
		if (!content && extra.length === 0) return null;
		let conversation = this.current;
		if (conversation && this.#busy(conversation.id)) return null;
		const target = this.#target();
		if (!target) return null;
		const { model } = target;
		if (!this.#available(model)) {
			this.error = { kind: 'unavailable', message: '', model };
			return null;
		}
		// A new conversation shows together with its first question, so everything on the screen moves once.
		const fresh = !conversation;
		if (!conversation) {
			try {
				conversation = await this.#make(titleFrom(openingWords(content, extra)), model);
			} catch (reason) {
				this.#saveError(reason);
				return null;
			}
		}
		const release = await this.claim(conversation.id);
		if (!release) {
			if (fresh) this.#enter(conversation);
			return null;
		}
		const user: ChatMessage = { id: newId(), parent: conversation.current, children: [], role: 'user', content, created_at: Date.now(), spark_meta: messageMeta(new Date(), globalThis.navigator?.onLine) };
		if (extra.length) user.extra = extra;
		const answer: ChatMessage = { id: newId(), parent: user.id, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
		conversation.messages = appendMessage(appendMessage(conversation.messages, user), answer);
		conversation.current = answer.id;
		this.sent = user.id;
		if (!conversation.name) conversation.name = titleFrom(openingWords(content, extra));
		if (fresh) this.#enter(conversation);
		void this.save(conversation);
		void this.#answer(conversation, { kind: 'write', message: answer.id, continueLast: false }, release, target);
		void this.refresh().catch(() => undefined);
		return conversation.id;
	}

	// A new version of an answer, next to the old one.
	async regenerate(messageId: string): Promise<void> {
		const conversation = this.current;
		const old = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !old || old.role !== 'assistant' || this.#busy(conversation.id)) return;
		const target = this.#target();
		if (!target) return;
		const release = await this.claim(conversation.id);
		if (!release) return;
		const answer: ChatMessage = { id: newId(), parent: old.parent, children: [], role: 'assistant', content: '', model: target.model, created_at: Date.now() };
		conversation.messages = appendMessage(conversation.messages, answer);
		conversation.current = answer.id;
		void this.save(conversation);
		await this.#answer(conversation, { kind: 'write', message: answer.id, continueLast: false }, release, target);
	}

	// Asks again after an error. The part of an answer that came after tools is written again in its place, so the tools do not
	// run twice; an answer without tools gets a new version.
	async retry(messageId: string): Promise<void> {
		const conversation = this.current;
		const failed = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !failed || this.#busy(conversation.id)) return;
		if (conversation.messages.find((item) => item.id === failed.parent)?.role !== 'tool') return this.regenerate(messageId);
		const target = this.#target();
		if (!target) return;
		const release = await this.claim(conversation.id);
		if (release) await this.#answer(conversation, { kind: 'write', message: messageId, continueLast: false }, release, target);
	}

	// Edits a message. send: a new version of the message is sent and answered (a branch); otherwise the
	// message changes in place and nothing is sent.
	async edit(messageId: string, text: string, send: boolean): Promise<void> {
		const conversation = this.current;
		const old = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !old || this.#busy(conversation.id)) return;
		if (!send || old.role !== 'user') {
			old.content = text;
			void this.save(conversation);
			return;
		}
		const target = this.#target();
		if (!target) return;
		const release = await this.claim(conversation.id);
		if (!release) return;
		const { model } = target;
		const user: ChatMessage = { id: newId(), parent: old.parent, children: [], role: 'user', content: text.trim(), created_at: Date.now(), spark_meta: messageMeta(new Date(), globalThis.navigator?.onLine) };
		if (old.extra?.length) user.extra = $state.snapshot(old.extra);
		const answer: ChatMessage = { id: newId(), parent: user.id, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
		conversation.messages = appendMessage(appendMessage(conversation.messages, user), answer);
		conversation.current = answer.id;
		void this.save(conversation);
		await this.#answer(conversation, { kind: 'write', message: answer.id, continueLast: false }, release, target);
	}

	// Asks the model to go on with an answer that stopped in the middle (3.10): in its text, or at its tools.
	async continueAnswer(messageId: string): Promise<void> {
		const conversation = this.current;
		const path = this.path;
		const at = path.findIndex((item) => item.id === messageId);
		const message = path[at];
		if (!conversation || !message || message.role === 'user' || this.#busy(conversation.id)) return;
		const asked = path.slice(0, at + 1).findLast((item) => item.role === 'assistant');
		if (!asked) return;
		const target = this.#target();
		if (!target) return;
		const release = await this.claim(conversation.id);
		if (!release) return;
		const atTools = message.role === 'tool' || (message.finish === 'tool_calls' && Boolean(message.tool_calls?.length));
		if (atTools) {
			this.#afterClosing(conversation, asked.id);
			await this.#answer(conversation, { kind: 'tools', message: asked.id }, release, target);
			return;
		}
		// Nothing was written yet, so there is nothing to go on from.
		const empty = !asked.content && !asked.reasoning;
		await this.#answer(conversation, { kind: 'write', message: asked.id, continueLast: !empty }, release, target);
	}

	// The answer of the user about one tool that waits for an approval.
	async decide(messageId: string, decision: Decision): Promise<void> {
		const conversation = [...this.#cache.values()].find((item) => this.isRunning(item.id) && item.messages.some((message) => message.id === messageId));
		const message = conversation?.messages.find((item) => item.id === messageId);
		const info = message?.tool;
		if (!conversation || !message || info?.state !== 'approval') return;
		if (decision === 'no') {
			this.#settle(message, 'denied', notRun.denied);
			this.#wake(message.id);
			return;
		}
		this.#approve(message);
		if (decision !== 'always') return;
		for (const other of conversation.messages) if (other.tool?.state === 'approval' && other.tool.name === info.name) this.#approve(other);
		const entry = this.tools.all.find((item) => item.name === info.name);
		try {
			if (entry) await this.tools.allowAlways(entry);
		} catch (reason) {
			this.notice = { kind: 'alwaysFailed', error: reason instanceof Error ? reason.message : String(reason) };
		}
	}

	#approve(message: ChatMessage): void {
		if (!message.tool) return;
		message.tool.approved = true;
		message.tool.state = 'queued';
		this.#wake(message.id);
	}

	// "Always" shows only when it would change something.
	canAllowAlways(name: string): boolean {
		const entry = this.tools.all.find((item) => item.name === name);
		return Boolean(entry && (entry.source === 'mcp' || entry.source === 'window') && canAlwaysAllow(entry.kind, this.tools.settings.behavior.approve_changes));
	}

	// After the limit of tool rounds: more rounds, or an answer without more tools.
	decideLimit(decision: 'more' | 'answer', id = this.current?.id): void {
		if (id) this.#limits.get(id)?.(decision);
	}

	showVersion(messageId: string, step: -1 | 1): void {
		const conversation = this.current;
		if (!conversation || this.isRunning(conversation.id)) return;
		const leaf = switchVersion(conversation.messages, messageId, step);
		if (!leaf) return;
		conversation.current = leaf;
		void this.save(conversation);
	}

	// Shows the version that has this message. Looking changes only this window: the choice is not saved until something else is.
	reveal(messageId: string): boolean {
		const conversation = this.current;
		if (!conversation) return false;
		if (this.path.some((message) => message.id === messageId)) return true;
		if (this.isRunning(conversation.id) || !conversation.messages.some((message) => message.id === messageId)) return false;
		conversation.current = leafOf(conversation.messages, messageId);
		return true;
	}

	// Stops the answer. A summary before it stops first: the message then goes out without it. all: everything ends.
	stop(id = this.current?.id, all = false): void {
		if (!id) return;
		this.compare.stop(id);
		const running = this.running[id];
		if (!running) return;
		if (running.compacting && !all) {
			running.compacting.abort();
			return;
		}
		running.controller.abort();
		void engine.stopStream(id);
	}

	// Ends the thinking of the answer being written, so the model answers now.
	async endThinking(): Promise<boolean> {
		const conversation = this.current;
		const running = conversation ? this.running[conversation.id] : undefined;
		const message = conversation?.messages.find((item) => item.id === running?.message);
		if (running?.phase !== 'thinking' || !message?.completion_id) return false;
		return this.#reasoningTimers.get(conversation!.id)?.stop() ?? engine.endThinking(message.completion_id, running.model);
	}

	async setConversationSettings(patch: Record<string, unknown>): Promise<void> {
		if (!this.current) {
			this.draft.settings = { ...this.draft.settings, ...patch };
			return;
		}
		this.current.settings = { ...this.current.settings, ...patch };
		await this.save(this.current);
	}

	async resetConversationSettings(keys: readonly ConversationKey[]): Promise<void> {
		const settings = { ...(this.current?.settings ?? this.draft.settings) };
		for (const key of keys) delete settings[key];
		if (!this.current) {
			this.draft.settings = settings;
			return;
		}
		this.current.settings = settings;
		await this.save(this.current);
	}

	// Another sampling profile for this conversation: nothing for the one of its model, "none", or the id of a profile of the user.
	// The values that were not saved go with the old one. Returns what brings them back.
	chooseSampling(choice: string | undefined): (() => void) | null {
		const conversation = this.current;
		const before = { ...$state.snapshot(this.overrides) };
		const settings: Record<string, unknown> = Object.fromEntries(Object.entries(before).filter(([key]) => key !== PROFILE_KEY && !(samplingKeys as readonly string[]).includes(key)));
		if (choice) settings[PROFILE_KEY] = choice;
		this.#putSettings(settings);
		if (Object.keys(samplingOf(before)).length === 0) return null;
		return () => {
			if (this.current !== conversation) return;
			const others = Object.fromEntries(Object.entries(this.overrides).filter(([key]) => key !== PROFILE_KEY));
			const lost = samplingOf(before);
			this.#putSettings({ ...others, ...lost, ...(PROFILE_KEY in before ? { [PROFILE_KEY]: before[PROFILE_KEY] } : {}) });
		};
	}

	// For a save of the sampling values that starts now. The result runs when it ended: what was saved is no longer a change of the
	// conversation it began in. choice: the profile the conversation uses from now on, or an empty text for the one of its model.
	savingSampling(): (saved: SamplingValues, choice?: string) => void {
		const began = this.current;
		return (saved, choice) => {
			const conversation = began ?? this.current;
			const settings: Record<string, unknown> = { ...(conversation?.settings ?? this.draft.settings) };
			// A value that moved again since then stays a change.
			for (const key of samplingKeys) if (key in saved && settings[key] === saved[key]) delete settings[key];
			if (choice) settings[PROFILE_KEY] = choice;
			else if (choice === '') delete settings[PROFILE_KEY];
			this.#putSettings(settings, conversation);
		};
	}

	#putSettings(settings: Record<string, unknown>, conversation: Conversation | null = this.current): void {
		if (!conversation) {
			this.draft.settings = settings;
			return;
		}
		conversation.settings = settings;
		void this.save(conversation);
	}

	async rename(id: string, name: string): Promise<void> {
		await this.#patch(id, { name: name.trim() });
	}

	async pin(id: string, pinned: boolean): Promise<void> {
		await this.#patch(id, { pinned });
	}

	// To a project, or out of one with an empty id. The next message has the instructions and the files of its new project.
	async move(id: string, project: string): Promise<void> {
		await this.#patch(id, { project });
	}

	async #patch(id: string, changes: { name?: string; pinned?: boolean; project?: string }): Promise<void> {
		await this.#saving.get(id);
		const revision = this.#cache.get(id)?.revision ?? this.list.find((item) => item.id === id)?.revision ?? 1;
		let summary: ConversationSummary;
		try {
			summary = await api.updateConversation(id, changes, revision);
		} catch (reason) {
			if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
			const fresh = await api.getConversation(id);
			summary = await api.updateConversation(id, changes, fresh.revision);
		}
		const open = this.#cache.get(id);
		if (open) {
			if (changes.name !== undefined) open.name = summary.name;
			if (changes.pinned !== undefined) open.pinned = summary.pinned;
			if (changes.project !== undefined) open.project = summary.project;
			open.revision = summary.revision;
		}
		this.list = this.list.map((item) => (item.id === id ? { ...item, project: undefined, ...summary } : item));
	}

	// To the recycle bin. The toast that follows can bring it back with restore.
	async remove(id: string): Promise<void> {
		this.#removed.add(id);
		this.stop(id, true);
		await this.#saving.get(id);
		try {
			await api.deleteConversation(id);
		} catch (reason) {
			this.#removed.delete(id);
			throw reason;
		}
		this.#cache.delete(id);
		this.tabs = this.tabs.filter((item) => item !== id);
		if (this.current?.id === id) this.current = null;
		this.list = this.list.filter((item) => item.id !== id);
	}

	async restore(id: string): Promise<void> {
		await api.restoreConversation(id);
		this.#removed.delete(id);
		await this.refresh();
	}

	// Deletes a conversation of the recycle bin for good. One that another window restored a moment ago stays.
	async removeForever(id: string): Promise<boolean> {
		const { conversations } = await api.listConversations('', true);
		const found = conversations.some((item) => item.id === id);
		if (found) await api.deleteConversation(id, true);
		await this.refresh();
		return found;
	}

	async emptyTrash(): Promise<number> {
		const { deleted } = await api.emptyTrash();
		await this.refresh();
		return deleted;
	}

	// An answer of the conversation is being written, here or in another window.
	isWriting(id: string): boolean {
		return this.#busy(id) || engine.pendingAnswers(this.storage).some((answer) => answer.conversation === id);
	}

	// A whole copy of a conversation. Returns its id, or null while an answer is being written.
	async duplicate(id: string, name: string): Promise<string | null> {
		if (this.isWriting(id)) return null;
		await this.#saving.get(id);
		return this.#add(copyOf(await api.getConversation(id), name));
	}

	// A new conversation with everything up to the last message of an answer.
	// won: the answer comes from a comparison, with its model and the name of the other one. The new conversation is no comparison.
	async branch(last: string, name: string, won?: { model: string; over: string }): Promise<string | null> {
		if (!this.current) return null;
		const branch = branchOf($state.snapshot(this.current), last, name);
		if (won) {
			const { [COMPARE_KEY]: _, ...settings } = branch.settings;
			Object.assign(branch, { model: won.model, settings });
			branch.messages.at(-1)!.chosen_over = won.over;
		}
		return this.#add(branch);
	}

	async #add(conversation: NewConversation): Promise<string> {
		const { id } = await api.createConversation(conversation);
		await this.refresh();
		return id;
	}

	async search(query: string, signal?: AbortSignal): Promise<ConversationSummary[]> {
		return (await api.listConversations(query.trim(), false, signal)).conversations;
	}

	// Saves the conversation. Saves of one conversation run one after the other, so this window never
	// conflicts with itself. A conflict with another window merges the messages of both and saves again.
	save(conversation: Conversation): Promise<void> {
		const previous = this.#saving.get(conversation.id) ?? Promise.resolve();
		const next = previous.then(() => this.#saveNow(conversation)).catch((reason: unknown) => this.#saveError(reason));
		this.#saving.set(conversation.id, next);
		return next;
	}

	async #saveNow(conversation: Conversation): Promise<void> {
		// An answer that stopped because its conversation went to the recycle bin does not save into it.
		if (this.#removed.has(conversation.id)) return;
		try {
			const saved = await api.saveConversation(conversation.id, payload(conversation), conversation.revision);
			conversation.revision = saved.revision;
			conversation.updated_at = saved.updated_at;
		} catch (reason) {
			if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
			const theirs = await api.getConversation(conversation.id);
			const mine = new Map(conversation.messages.map((message) => [message.id, message]));
			const merged = theirs.messages.map((message) => mine.get(message.id) ?? message);
			for (const message of conversation.messages) if (!theirs.messages.some((item) => item.id === message.id)) merged.push(message);
			for (const message of merged) message.children = [...new Set([...message.children, ...merged.filter((item) => item.parent === message.id).map((item) => item.id)])];
			conversation.messages = merged;
			conversation.name = theirs.name;
			conversation.pinned = theirs.pinned;
			conversation.project = theirs.project;
			if (theirs.settings[FOLLOW_GLOBAL_KEY] === true) conversation.settings = { ...conversation.settings, [FOLLOW_GLOBAL_KEY]: true };
			const saved = await api.saveConversation(conversation.id, payload(conversation), theirs.revision);
			conversation.revision = saved.revision;
			conversation.updated_at = saved.updated_at;
		}
	}

	#saveError(reason: unknown): void {
		this.error = { kind: 'save', message: reason instanceof Error ? reason.message : String(reason) };
	}

	#available(model: string): boolean {
		const entry = this.live.library?.models.find((item) => item.id === model);
		return !entry || (entry.available && !entry.missing);
	}

	// Reads a stored file as a data URL, once per file.
	readFile = (id: string): Promise<string> => {
		let known = this.#files.get(id);
		if (!known) {
			known = fetch(attachmentUrl(id))
				.then((response) => {
					if (!response.ok) throw new Error(response.statusText);
					return response.blob();
				})
				.then(
					(blob) =>
						new Promise<string>((resolve, reject) => {
							const reader = new FileReader();
							reader.onload = () => resolve(String(reader.result));
							reader.onerror = () => reject(reader.error);
							reader.readAsDataURL(blob);
						})
				);
			known.catch(() => this.#files.delete(id));
			this.#files.set(id, known);
		}
		return known;
	};

	#vision(model: string, props: engine.ModelProps | null): boolean {
		if (props) return props.vision;
		return canSee(this.live.library?.models.find((item) => item.id === model));
	}

	#hears(model: string, props: engine.ModelProps | null): boolean {
		return props?.audio ?? canHear(this.live.library?.models.find((item) => item.id === model));
	}

	// Only one window at a time writes to a conversation, so a tool never runs twice and no text is lost. The lock ends with
	// the window. null: another window has it.
	async claim(id: string): Promise<(() => void) | null> {
		const release = await this.lock(id);
		if (!release) this.notice = { kind: 'otherWindow' };
		return release;
	}

	#busy(id: string): boolean {
		return this.isRunning(id) || this.#claims.has(id);
	}

	async lock(id: string): Promise<(() => void) | null> {
		if (this.#claims.has(id)) return null;
		this.#claims.add(id);
		const open = () => void this.#claims.delete(id);
		const locks = globalThis.navigator?.locks as LockManager | undefined;
		if (!locks) return open;
		return new Promise((resolve) => {
			locks
				.request(`spark-ui.answer.${id}`, { ifAvailable: true }, (lock) => {
					if (!lock) {
						open();
						resolve(null);
						return undefined;
					}
					return new Promise<void>((unlock) => {
						resolve(() => {
							open();
							unlock();
						});
					});
				})
				.catch(() => resolve(open));
		});
	}

	#begin(id: string, values: Pick<Running, 'message' | 'model'> & Partial<Running>): Running {
		const running = newRunning(values);
		this.running = { ...this.running, [id]: running };
		// The kept object, so every change to it shows.
		return this.running[id] ?? running;
	}

	#wake(key: string): void {
		const wake = this.#waiting.get(key);
		this.#waiting.delete(key);
		wake?.();
	}

	// Until the user answers a card, or stops the answer.
	#wait(key: string, signal: AbortSignal): Promise<void> {
		if (signal.aborted) return Promise.resolve();
		return new Promise((resolve) => {
			const stop = () => this.#wake(key);
			this.#waiting.set(key, () => {
				signal.removeEventListener('abort', stop);
				resolve();
			});
			signal.addEventListener('abort', stop, { once: true });
		});
	}

	// Whether the chat template of a model has tools. null: not known.
	supportsTools(model: string): boolean | null {
		return this.live.library?.models.find((item) => item.id === model)?.metadata?.supports_tools ?? null;
	}

	// Very small models copy the time and the instructions of the app into their answers, so "auto" leaves them out there.
	#addsContext(model: string, choice: 'auto' | 'on' | 'off' = 'auto'): boolean {
		if (choice !== 'auto') return choice === 'on';
		const size = this.live.library?.models.find((item) => item.id === model)?.metadata?.params;
		return !size || size >= SMALLEST_WITH_CONTEXT;
	}

	get legacyToolsConflict(): boolean {
		if (!this.current) return false;
		const off = conversationOff(this.current.settings);
		return globalSources(this.tools.settings, this.tools.servers).some((source) => source.on && sourceOff(off, source.source));
	}

	async followGlobalTools(): Promise<void> {
		const conversation = this.current;
		if (!conversation || !this.legacyToolsConflict) return;
		const previous = this.#saving.get(conversation.id) ?? Promise.resolve();
		const next = previous.then(async () => {
			conversation.settings = { ...conversation.settings, [FOLLOW_GLOBAL_KEY]: true };
			try {
				await this.#saveNow(conversation);
			} catch (reason) {
				const restored = { ...conversation.settings };
				delete restored[FOLLOW_GLOBAL_KEY];
				conversation.settings = restored;
				throw reason;
			}
		});
		this.#saving.set(conversation.id, next.catch((reason: unknown) => this.#saveError(reason)));
		await next;
	}

	// Recheck queued approvals after a global settings change, even if another window made it.
	recheckToolApprovals(): void {
		for (const kit of this.#activeKits.values()) {
			for (const entry of kit.entries) if (!this.#toolAllowed(entry)) kit.revoked.add(entry.name);
		}
		for (const conversation of this.#cache.values()) {
			if (!this.isRunning(conversation.id)) continue;
			for (const message of conversation.messages) if (message.tool?.state === 'approval') this.#wake(message.id);
		}
	}

	#activeKits = new Map<string, ToolKit>();

	#toolAllowed(entry: ToolEntry): boolean {
		const settings = this.tools.settings;
		if (entry.source === 'mcp') {
			const server = this.tools.servers.find((item) => item.id === entry.server);
			return settings.behavior.mcp && (this.tools.live.mcp === null || server?.enabled === true)
				&& server?.tools?.find((item) => item.name === entry.tool)?.permission !== 'block';
		}
		if (entry.source === 'folder') return settings.folder[folderGroup(entry)];
		return allTools(entry.source === 'builtin' ? [entry] : [], settings).some((item) => item.source === entry.source && sourceOf(item) === sourceOf(entry));
	}

	// What the model may use in this answer. Without tools in its template it gets none.
	async #kit(conversation: Conversation, model: string, signal: AbortSignal, withTools = true): Promise<ToolKit> {
		const [props, profile, project] = await Promise.all([engine.modelProps(model), api.getModelProfile(model).catch(() => null), conversation.project ? this.projects?.context(conversation.project) : undefined]);
		const kit: ToolKit = { entries: [], definitions: [], revoked: new Set(), math: false, vision: this.#vision(model, props), audio: this.#hears(model, props), maxText: longestResult(props?.contextSize ?? 0), reasoning: profile?.profile.chat_reasoning, depth: profile?.profile.reasoning, knowledgeCutoff: profile?.profile.knowledge_cutoff, context: this.#addsContext(model, profile?.profile.chat_context), project };
		const supported = withTools && this.supportsTools(model);
		if (supported !== true) return kit;
		const prefs = await api.getUiPreferences().catch(() => null);
		if (!prefs || signal.aborted) return kit;
		if (!this.live.ui || prefs.revision > this.live.ui.revision) this.live.apply('ui', prefs);
		const settings = this.tools.settings;
		kit.math = settings.builtin.math;
		const managed = await this.tools.ready(settings, signal).catch(() => []);
		kit.entries = toolsFor(managed, settings, { supported, off: conversationOff(conversation.settings), vision: kit.vision, audio: kit.audio });
		// Plain copies, so the engine gets the same text in every round.
		kit.definitions = kit.entries.map((entry) => $state.snapshot(entry.definition));
		return kit;
	}

	// One answer from its first request to its end: while the model asks for tools, they run and it goes on.
	async #answer(conversation: Conversation, first: Step, release: () => void, target: Target): Promise<void> {
		const find = (id: string) => conversation.messages.find((item) => item.id === id);
		const start = find(first.message);
		if (!start) {
			release();
			return;
		}
		this.#preEncode?.abort();
		const { model } = target;
		let { load } = target;
		conversation.model = model;
		this.chosen = model;
		const running = this.#begin(conversation.id, { message: first.message, model, ...(first.kind === 'replay' ? { resumed: true, started: first.started } : {}) });
		const { signal } = running.controller;
		const settings = this.#settingsOf(conversation, model);
		let kit: ToolKit | null = null;
		// 0: no limit on tool rounds
		let allowed = this.tools.settings.behavior.max_rounds || Infinity;
		let answerNow = false;
		let recovered = false;
		let step = first;
		try {
			for (;;) {
				running.message = step.message;
				if (step.kind === 'replay') await this.#replay(conversation, running, step);
				if (step.kind === 'write') {
					kit ??= await this.#kit(conversation, model, signal);
					this.#activeKits.set(conversation.id, kit);
					await this.#request(conversation, running, step, settings, kit, answerNow, load);
					load = false;
					const again = await this.#recover(conversation, running, step, settings, kit, recovered);
					if (again) {
						recovered = true;
						step = again;
						continue;
					}
				}
				const message = find(step.message);
				if (!message || (step.kind !== 'tools' && (message.finish !== 'tool_calls' || !message.tool_calls?.length))) break;
				if (answerNow) {
					// The model asked for a tool although it was told to answer.
					delete message.tool_calls;
					message.finish = 'stop';
					break;
				}
				kit ??= await this.#kit(conversation, model, signal);
				this.#activeKits.set(conversation.id, kit);
				// The first answer loads the model, and only then its size is known.
				kit.maxText = longestResult((await engine.modelProps(model))?.contextSize ?? 0);
				this.#plan(conversation, step.message, kit);
				running.rounds += 1;
				if (running.rounds > allowed) {
					if ((await this.#limit(conversation, running)) === 'more') allowed += this.tools.settings.behavior.max_rounds;
					else answerNow = true;
				}
				if (!(await this.#runTools(conversation, step.message, running, kit, answerNow))) break;
				const next: ChatMessage = { id: newId(), parent: conversation.current, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
				conversation.messages = appendMessage(conversation.messages, next);
				conversation.current = next.id;
				void this.save(conversation);
				step = { kind: 'write', message: next.id, continueLast: false };
			}
			if (find(step.message)?.finish === 'stop') {
				kit ??= await this.#kit(conversation, model, signal);
				await this.#afterAnswer(conversation, running, settings, kit);
				if (settings.preEncode && !signal.aborted) void this.#readAhead(conversation, model, kit);
			}
		} catch (reason) {
			const message = find(running.message);
			if (message) this.#failed(message, reason, signal.aborted);
		} finally {
			this.#activeKits.delete(conversation.id);
			this.#finish(conversation);
			release();
		}
		void this.#title(conversation, model, kit);
	}

	// After the first answer, a model writes a title instead of the first line (4.14): the helper model, or without one the
	// model of the conversation, after the answer and at low priority (8.3.12).
	async #title(conversation: Conversation, model: string, kit: ToolKit | null): Promise<void> {
		const { titleMode, titleTemplate } = this.defaults;
		const path = pathTo(conversation.messages, conversation.current);
		const asked = path.filter((message) => message.role === 'user');
		const first = asked[0];
		const answer = path.findLast((message) => message.role === 'assistant');
		const before = conversation.name;
		const helper = this.live.status?.config?.background_model;
		if (this.unloading === model) return;
		if (titleMode !== 'helper' || asked.length !== 1 || !first || !answer?.content || answer.finish === 'error') return;
		// A name that the user wrote stays.
		if (before !== titleFrom(openingWords(first.content, first.extra))) return;
		const controller = new AbortController();
		this.#background.set(controller, helper || model);
		try {
			let body = helperTitleBody(titlePrompt(titleTemplate, first.content || spoken(first.extra), answer.content));
			if (!helper) {
				const tools = kit ?? (await this.#kit(conversation, model, controller.signal));
				const settings = this.#settingsOf(conversation, model, this.defaults);
				body = ownTitleBody(await this.#quietBody(conversation, path, model, settings, tools), titleTemplate, first.content, answer.content);
			}
			const title = await writeTitle(body, conversation.id, controller.signal);
			if (title && conversation.name === before && !this.#removed.has(conversation.id)) await this.rename(conversation.id, title);
		} catch {
			// The first line stays.
		} finally {
			this.#background.delete(controller);
		}
	}

	// One question to the model: sends the request and applies the stream to the message as it arrives. load: the model loads first.
	async #request(conversation: Conversation, running: Running, step: Extract<Step, { kind: 'write' }>, settings: ChatSettings, kit: ToolKit, answerNow: boolean, load: boolean): Promise<void> {
		const message = conversation.messages.find((item) => item.id === step.message);
		if (!message) return;
		const { model } = running;
		const { signal } = running.controller;
		const fresh = () => Object.assign(running, { phase: 'waiting', progress: 0, done: 0, total: 0, prompt: 0, tokens: 0, started: Date.now(), thinkingSince: undefined, driveStart: driveBytes(this.live, model), resumed: false, overflow: false });
		fresh();
		message.finish = null;
		delete message.error;
		// Calls that were cut in the middle: the model writes them again.
		delete message.tool_calls;
		if (!step.continueLast) {
			message.content = '';
			delete message.reasoning;
			delete message.thinking_ms;
		}
		const base = message.content;
		engine.rememberAnswer({ conversation: conversation.id, message: message.id, model, started: running.started, kept: base.length }, this.storage);
		try {
			signal.throwIfAborted();
			// A load that was asked a moment ago reaches the manager before the message, which is refused when the model does not run.
			if (load) await this.load(model);
			else await this.#asking?.catch(() => undefined);
			signal.throwIfAborted();
			if (await this.#makeRoom(conversation, running, step, settings, kit)) fresh();
			signal.throwIfAborted();
			const path = pathTo(conversation.messages, step.continueLast ? message.id : message.parent);
			const props = await engine.modelProps(model);
			const previous = this.#lastTemplateReasoning(conversation, model);
			const reasoning = reasoningRequest(settings, props?.reasoning, kit.reasoning, previous, kit.depth);
			const sparkContext = this.#sparkContext(conversation, path, model, kit, settings);
			const body = await buildRequest(path, settings, { model, vision: this.#vision(model, props), hears: this.#hears(model, props), continueLast: step.continueLast, tools: kit.definitions, answerNow, sparkContext, project: kit.project, reasoning }, this.readFile);
			const template = body.chat_template_kwargs as { enable_thinking?: unknown } | undefined;
			message.spark_reasoning = {
				...(typeof body.reasoning_effort === 'string' ? { reasoning_effort: body.reasoning_effort } : {}),
				...(typeof template?.enable_thinking === 'boolean' ? { enable_thinking: template.enable_thinking } : {})
			};
			const stream = await engine.startAnswer(body, conversation.id, signal);
			conversation.settings.sparkLastReasoning = { ...this.#templateReasoningByModel(conversation), [model]: message.spark_reasoning };
			const pending = engine.pendingAnswers(this.storage).find((item) => item.conversation === conversation.id && item.message === message.id);
			if (pending && reasoning.seconds !== undefined) engine.rememberAnswer({ ...pending, reasoningSeconds: reasoning.seconds }, this.storage);
			await this.#apply(conversation, message, stream, signal, base, reasoning.seconds);
		} catch (reason) {
			if (!signal.aborted) await this.stillHere();
			this.#failed(message, reason, signal.aborted);
		}
		measureDrive(this.live, message, running);
	}

	// The request for one answer of a comparison: as in the chat, without tools. seconds: how long the model may think.
	async compareBody(conversation: Conversation, message: ChatMessage, model: string, signal: AbortSignal): Promise<{ body: Record<string, unknown>; seconds: number | undefined }> {
		this.#preEncode?.abort();
		const settings = this.#settingsOf(conversation, model);
		const kit = await this.#kit(conversation, model, signal, false);
		const props = await engine.modelProps(model);
		const path = pathTo(conversation.messages, message.parent);
		const reasoning = reasoningRequest(settings, props?.reasoning, kit.reasoning, this.#lastTemplateReasoning(conversation, model), kit.depth);
		const body = await buildRequest(path, settings, { model, vision: kit.vision, hears: kit.audio, tools: [], sparkContext: this.#sparkContext(conversation, path, model, kit, settings), project: kit.project, reasoning }, this.readFile);
		return { body, seconds: reasoning.seconds };
	}

	// The request of the conversation for work of the program, such as a title or a summary: the messages and the tools as in the
	// next answer, so the engine has read most of it already, and without thinking.
	#quietBody(conversation: Conversation, path: readonly ChatMessage[], model: string, settings: ChatSettings, kit: ToolKit): Promise<Record<string, unknown>> {
		const reasoning = { template: this.#lastTemplateReasoning(conversation, model) ?? {}, budget: 0, seconds: undefined, message: undefined };
		return buildRequest(path, settings, { model, vision: kit.vision, hears: kit.audio, tools: kit.definitions, sparkContext: this.#sparkContext(conversation, path, model, kit, settings), project: kit.project, reasoning }, this.readFile);
	}

	async #compactWork(conversation: Conversation, running: Running, path: readonly ChatMessage[], pending: number, settings: ChatSettings, kit: ToolKit): Promise<CompactWork> {
		const { model } = running;
		const props = await engine.modelProps(model);
		const controller = new AbortController();
		const { signal } = running.controller;
		if (signal.aborted) controller.abort();
		else signal.addEventListener('abort', () => controller.abort(), { once: true });
		// The same messages are counted, summarized and checked, so their request is built once.
		let built: { key: string; body: Promise<Record<string, unknown>> } | null = null;
		return {
			model, settings, path, pending, contextSize: props?.contextSize ?? 0, signal: controller.signal,
			body: (messages) => {
				const key = messages.map((message) => `${message.id}${message.compact?.summary ?? ''}`).join();
				if (built?.key !== key) built = { key, body: this.#quietBody(conversation, messages, model, settings, kit) };
				return built.body;
			},
			onStart: () => {
				Object.assign(running, { phase: 'compacting', progress: 0, done: 0, total: 0, prompt: 0, tokens: 0, part: 1, parts: 1 });
				running.compacting = controller;
			},
			onEvent: (event, part, parts) => {
				if (part !== running.part) Object.assign(running, { progress: 0, done: 0, total: 0, tokens: 0 });
				Object.assign(running, { part, parts });
				if (event.type === 'progress') {
					running.done = Math.max(0, event.processed - event.cache);
					running.total = Math.max(0, event.total - event.cache);
					running.progress = running.total > 0 ? Math.min(1, running.done / running.total) : 1;
				} else if (event.type === 'delta') running.tokens += 1;
			}
		};
	}

	// Runs a summary and puts it on its message. One that failed, that the user stopped or that saves no room changes nothing.
	async #compact(conversation: Conversation, running: Running, work: CompactWork, make: (work: CompactWork) => Promise<Outcome | null>): Promise<Outcome | null> {
		try {
			const result = await make(work);
			// The same summary would be written again at the next round of this answer.
			if (result?.kind === 'small') running.noSummary = true;
			const message = result?.kind === 'summary' ? conversation.messages.find((item) => item.id === result.message) : undefined;
			if (result?.kind !== 'summary' || !message) return result;
			message.compact = result.compact;
			void this.save(conversation);
			return result;
		} finally {
			delete running.compacting;
		}
	}

	#compactFailed(running: Running, work: CompactWork, reason: unknown): void {
		running.noSummary = true;
		if (!work.signal.aborted) this.notice = { kind: 'compactFailed', ...summaryProblem(reason) };
	}

	// Before each question to the model: a conversation that almost fills the context is summarized first, up to the new message.
	// A summary that failed or was stopped does not stop the message. true: there is a new summary.
	async #makeRoom(conversation: Conversation, running: Running, step: Extract<Step, { kind: 'write' }>, settings: ChatSettings, kit: ToolKit): Promise<boolean> {
		const message = conversation.messages.find((item) => item.id === step.message);
		const path = pathTo(conversation.messages, step.continueLast ? step.message : (message?.parent ?? null));
		const work = await this.#compactWork(conversation, running, path, 1, settings, kit);
		// The numbers of an answer that goes on are measured again.
		if (step.continueLast && message) delete message.timings;
		let done = false;
		try {
			if (!running.noSummary) done = ['summary', 'small'].includes((await this.#compact(conversation, running, work, whenFull))?.kind ?? '');
		} catch (reason) {
			this.#compactFailed(running, work, reason);
			done = true;
		}
		if (!running.controller.signal.aborted) await checkFits({ ...work, signal: running.controller.signal, path: pathTo(conversation.messages, path.at(-1)?.id ?? null) }, kit.project !== undefined);
		return done;
	}

	// The context was full: the engine refused the question, or the answer ran into the end of the context. The conversation is
	// summarized and the model tries once more; an answer that was cut goes on from its last word. null: the answer ends here.
	async #recover(conversation: Conversation, running: Running, step: Extract<Step, { kind: 'write' }>, settings: ChatSettings, kit: ToolKit, again: boolean): Promise<Step | null> {
		const message = conversation.messages.find((item) => item.id === step.message);
		const { signal } = running.controller;
		if (!message || signal.aborted) return null;
		const { overflow } = running;
		const contextSize = (await engine.modelProps(running.model))?.contextSize ?? 0;
		if (!overflow && (again || !endsAtContext(message, contextSize, settings.max_tokens))) return null;
		const project = kit.project !== undefined;
		const work = await this.#compactWork(conversation, running, pathTo(conversation.messages, overflow && !step.continueLast ? message.parent : message.id), 1, settings, kit);
		try {
			if (settings.autoCompact && !again && (await this.#compact(conversation, running, work, (value) => byReason(value, 'overflow')))?.kind === 'summary') return { kind: 'write', message: message.id, continueLast: overflow ? step.continueLast : true };
		} catch (reason) {
			this.#compactFailed(running, work, reason);
		}
		if (overflow && !signal.aborted) this.error = { kind: 'context', message: '', model: running.model, reason: await reasonOf(work, project) };
		return null;
	}

	// At the end of an answer, so the next message does not wait for the summary.
	async #afterAnswer(conversation: Conversation, running: Running, settings: ChatSettings, kit: ToolKit): Promise<void> {
		if (running.noSummary) return;
		const work = await this.#compactWork(conversation, running, pathTo(conversation.messages, conversation.current), 0, settings, kit);
		try {
			// The answer is complete, so it shows its buttons while the summary is written.
			const { onStart } = work;
			work.onStart = () => {
				running.message = '';
				onStart();
			};
			await this.#compact(conversation, running, work, whenFull);
		} catch (reason) {
			this.#compactFailed(running, work, reason);
		}
	}

	// Work on the summaries of a conversation that the user asked for. It may be another one than the open one.
	async #byHand(id: string, run: (conversation: Conversation, running: Running, kit: ToolKit, settings: ChatSettings) => Promise<Outcome | null>, early?: (conversation: Conversation, settings: ChatSettings) => Outcome | null): Promise<CompactResult> {
		if (this.isWriting(id)) return { kind: 'busy' };
		const target = this.#target('compact');
		if (!target) return { kind: 'model' };
		const { model } = target;
		const conversation = await this.#loaded(id);
		const known = early?.(conversation, this.#settingsOf(conversation, model));
		if (known && known.kind !== 'summary') return known;
		const release = await this.lock(id);
		if (!release) return { kind: 'busy' };
		this.#preEncode?.abort();
		const running = this.#begin(id, { message: '', model, phase: 'compacting' });
		const { signal } = running.controller;
		try {
			if (target.load) await this.load(model);
			else await this.#asking?.catch(() => undefined);
			// A model that loads now tells the size of its context only at the end.
			while (!(await engine.modelProps(model)) && this.#runs(model) && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 500));
			signal.throwIfAborted();
			const settings = this.#settingsOf(conversation, model);
			const done = await run(conversation, running, await this.#kit(conversation, model, signal), settings);
			if (!done) return { kind: 'short', covered: 0, least: 0 };
			return done.kind === 'summary' ? { kind: 'done', before: done.compact.before ?? 0, after: done.compact.after ?? 0 } : done;
		} catch (reason) {
			return signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError') ? { kind: 'stopped' } : { kind: 'failed', ...summaryProblem(reason) };
		} finally {
			this.#finish(conversation);
			release();
		}
	}

	compactNow(id: string): Promise<CompactResult> {
		return this.#byHand(
			id,
			async (conversation, running, kit, settings) => {
				const work = await this.#compactWork(conversation, running, pathTo(conversation.messages, conversation.current), 0, settings, kit);
				return this.#compact(conversation, running, work, (value) => byReason(value, 'hand'));
			},
			(conversation, settings) => surelyShort(pathTo(conversation.messages, conversation.current), settings)
		);
	}

	// Writes the summary of the same messages again.
	async compactAgain(messageId: string): Promise<CompactResult> {
		const id = this.current?.id;
		if (!id) return { kind: 'stopped' };
		return this.#byHand(id, async (conversation, running, kit, settings) => {
			const work = await this.#compactWork(conversation, running, pathTo(conversation.messages, conversation.current), 0, settings, kit);
			return this.#compact(conversation, running, work, (value) => compactAgain(value, messageId));
		});
	}

	// The model reads the messages themselves again.
	undoCompact(messageId: string): void {
		const conversation = this.current;
		const message = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !message?.compact || this.#busy(conversation.id)) return;
		delete message.compact;
		void this.save(conversation);
	}

	// Reads again an answer that the engine still has, after the window reloaded.
	async #replay(conversation: Conversation, running: Running, step: Extract<Step, { kind: 'replay' }>): Promise<void> {
		const message = conversation.messages.find((item) => item.id === step.message);
		if (!message) return;
		const { signal } = running.controller;
		try {
			const stream = await engine.replayStream(step.stream, signal);
			if (!stream) {
				message.finish ??= 'aborted';
				return;
			}
			message.finish = null;
			delete message.tool_calls;
			if (step.kept === 0) {
				delete message.reasoning;
				delete message.first_token_ms;
			}
			await this.#apply(conversation, message, stream, signal, message.content.slice(0, step.kept));
		} catch (reason) {
			if (!signal.aborted) await this.stillHere();
			this.#failed(message, reason, signal.aborted);
		}
	}

	// Adds a message for the result of every call, so the cards show at once and the conversation keeps what was asked.
	#plan(conversation: Conversation, asked: string, kit: ToolKit): void {
		const message = conversation.messages.find((item) => item.id === asked);
		if (!message || resultsAfter(pathTo(conversation.messages, conversation.current), asked).length > 0) return;
		message.tool_calls = withIds(message.tool_calls ?? [], newId);
		let parent = asked;
		for (const call of $state.snapshot(message.tool_calls)) {
			const name = call.function?.name ?? '';
			const entry = kit.entries.find((item) => item.name === name);
			const result: ChatMessage = { id: newId(), parent, children: [], role: 'tool', content: '', tool_call_id: call.id, created_at: Date.now(), tool: infoOf(name, entry) };
			conversation.messages = appendMessage(conversation.messages, result);
			parent = result.id;
		}
		conversation.current = parent;
	}

	#settle(message: ChatMessage, state: CallState, text: string): void {
		message.content = text;
		if (message.tool) message.tool.state = state;
	}

	// The answer is at its tools from now on, for a window that opens after this one closes.
	#atTools(conversation: Conversation, running: Running): void {
		engine.rememberAnswer({ conversation: conversation.id, message: running.message, model: running.model, started: Date.now(), tools: true }, this.storage);
	}

	#tellWaiting(conversation: Conversation): void {
		this.notice = { kind: 'approval', conversation: conversation.id, name: conversation.name };
	}

	// Asks the user whether a long chain of tools goes on.
	async #limit(conversation: Conversation, running: Running): Promise<'more' | 'answer'> {
		const key = `limit:${conversation.id}`;
		let result: 'more' | 'answer' = 'answer';
		this.#limits.set(conversation.id, (decision) => {
			result = decision;
			this.#wake(key);
		});
		running.phase = 'limit';
		this.#atTools(conversation, running);
		void this.save(conversation);
		this.#tellWaiting(conversation);
		await this.#wait(key, running.controller.signal);
		this.#limits.delete(conversation.id);
		return result;
	}

	// Runs the tools one message asked for, in order. skip: none of them runs, and the model answers with what it has.
	// false: the answer ends here.
	async #runTools(conversation: Conversation, asked: string, running: Running, kit: ToolKit, skip: boolean): Promise<boolean> {
		const { signal } = running.controller;
		const calls = conversation.messages.find((item) => item.id === asked)?.tool_calls ?? [];
		const results = resultsAfter(pathTo(conversation.messages, conversation.current), asked);
		// A tool of this answer, with the permission it has now.
		const entryOf = (name: string) => {
			const offered = kit.entries.find((entry) => entry.name === name);
			if (!offered || kit.revoked.has(name) || !this.#toolAllowed(offered)) return undefined;
			const current = this.tools.all.find((entry) => entry.source === offered.source && entry.server === offered.server && entry.tool === offered.tool) ?? offered;
			if (current.source === 'mcp') {
				const permission = this.tools.servers.find((server) => server.id === current.server)?.tools?.find((tool) => tool.name === current.tool)?.permission;
				if (permission === 'always' && !canAlwaysAllow(current.kind, this.tools.settings.behavior.approve_changes)) return { ...current, permission: 'ask' as const };
				if (permission) return { ...current, permission };
			}
			return current;
		};
		running.phase = 'tools';
		this.#atTools(conversation, running);
		for (const message of results) {
			if (!message.tool || !isOpen(message.tool.state)) continue;
			const entry = entryOf(message.tool.name);
			if (skip) this.#settle(message, 'stopped', signal.aborted ? notRun.stopped : notRun.limit);
			else message.tool.state = entry?.permission === 'ask' && !message.tool.approved ? 'approval' : 'queued';
		}
		void this.save(conversation);
		for (const message of results) {
			const info = message.tool;
			if (!info || !isOpen(info.state)) continue;
			const values = argumentsOf(calls.find((call) => call.id === message.tool_call_id));
			while (isOpen(info.state)) {
				if (signal.aborted) {
					this.#settle(message, 'stopped', notRun.stopped);
					break;
				}
				running.tool = info.name;
				const entry = entryOf(info.name);
				if (entry?.permission === 'block' || (!entry && kit.entries.some((offered) => offered.name === info.name))) {
					this.#settle(message, 'blocked', notRun.blocked);
					break;
				}
				if (info.state === 'approval') {
					running.phase = 'approval';
					this.#tellWaiting(conversation);
					await this.#wait(message.id, signal);
					continue;
				}
				running.phase = 'tools';
				let math = kit.math;
				if (entry?.source === 'window') {
					// The manager owns the switches, including for tools that execute inside this window.
					const prefs = await api.getUiPreferences().catch(() => null);
					if (prefs && (!this.live.ui || prefs.revision > this.live.ui.revision)) this.live.apply('ui', prefs);
					const latest = prefs ? allTools([], readToolSettings(this.live.ui?.values.tools)).find((item) => item.name === entry.name) : undefined;
					if (!latest || latest.permission === 'block' || kit.revoked.has(info.name)) {
						this.#settle(message, 'blocked', notRun.blocked);
						break;
					}
					if (latest.permission === 'ask' && !info.approved) {
						info.state = 'approval';
						continue;
					}
					math = math && this.tools.settings.builtin.math;
				}
				if (signal.aborted) continue;
				info.state = 'running';
				// A tool that changes something is written down before it starts, so a window that closes never runs it twice.
				const saved = this.save(conversation);
				if (entry && entry.kind !== 'read') await saved;
				if (entry && (kit.revoked.has(info.name) || !this.#toolAllowed(entry))) {
					this.#settle(message, 'blocked', notRun.blocked);
					break;
				}
				const outcome = await runCall(entry, info.name, values, { conversation: conversation.id, approved: info.approved === true, kit: { ...kit, math }, signal });
				// A window that closes writes nothing more: the one that opens next goes on from here.
				if (!signal.aborted) await this.stillHere();
				if (outcome.state === 'approval') {
					info.approved = false;
					info.state = 'approval';
					continue;
				}
				if (outcome.extra) message.extra = outcome.extra;
				if (outcome.milliseconds !== undefined) info.milliseconds = outcome.milliseconds;
				this.#settle(message, outcome.state, outcome.text);
			}
			void this.save(conversation);
		}
		running.tool = '';
		// Custom tools are only shown, so an answer that used nothing else ends here.
		return !signal.aborted && (results.length === 0 || results.some((message) => message.tool?.state !== 'custom'));
	}

	async #apply(conversation: Conversation, message: ChatMessage, stream: ReadableStream<Uint8Array>, signal: AbortSignal, base: string, seconds?: number): Promise<void> {
		const running = this.running[conversation.id];
		message.content = base;
		const pending = running?.watching ? undefined : engine.pendingAnswers(this.storage)
			.find((item) => item.conversation === conversation.id && item.message === message.id);
		const timer = new ReasoningTimer(pending?.reasoningSeconds ?? seconds, () => !signal.aborted && message.completion_id
			? engine.endThinking(message.completion_id, running?.model ?? message.model ?? '')
			: Promise.resolve(false), pending?.reasoningClock, (clock) => {
				if (pending && pending.reasoningSeconds !== undefined) engine.rememberAnswer({ ...pending, reasoningClock: clock }, this.storage);
			});
		this.#reasoningTimers.set(conversation.id, timer);
		const abort = () => timer.finish();
		signal.addEventListener('abort', abort, { once: true });
		try {
			for await (const event of readChat(readSse(textChunks(stream)))) {
				if (signal.aborted) break;
				this.#event(message, running, event);
				if (event.type === 'delta') {
					if (event.reasoning) timer.start();
					if (event.content || event.toolCalls.length) timer.finish();
				}
			}
		} finally {
			timer.finish();
			signal.removeEventListener('abort', abort);
			if (this.#reasoningTimers.get(conversation.id) === timer) this.#reasoningTimers.delete(conversation.id);
			if (running?.thinkingSince !== undefined && running.phase === 'thinking') message.thinking_ms = Date.now() - running.thinkingSince;
		}
		if (message.finish) return;
		// The engine always ends an answer with a reason. Without one the connection broke, and the text is a part of it.
		if (!signal.aborted) await this.stillHere();
		message.finish = 'aborted';
	}

	// The requests of a window that reloads or closes break off a moment before it goes, while the engine keeps writing.
	// That is not an error: the window that opens next reads the rest (resume). So wait here, and only a window that
	// stayed after all goes on to say that the answer stopped.
	async stillHere(): Promise<void> {
		if (!this.#leaving) return;
		await new Promise((resolve) => setTimeout(resolve, 4000));
		this.#leaving = false;
	}

	#event(message: ChatMessage, running: Running | undefined, event: StreamEvent): void {
		const failed = applyEvent(message, running, event);
		if (failed) this.#failed(message, failed, false);
	}

	#failed(message: ChatMessage, reason: unknown, aborted: boolean): void {
		if (aborted) {
			message.finish = 'aborted';
			return;
		}
		message.finish = 'error';
		message.error = reason instanceof Error ? reason.message : String(reason);
		const code = reason instanceof ApiError ? reason.code : undefined;
		if (reason instanceof ContextError || code === CONTEXT_CODE) {
			message.error = CONTEXT_FULL;
			// What the engine refused may still fit after a summary (recover). What was not sent at all may not.
			const running = Object.values(this.running).find((item) => item.message === message.id);
			if (reason instanceof ContextError || !running) this.error = { kind: 'context', message: '', model: message.model, reason: reason instanceof ContextError ? reason.reason : 'conversation' };
			else running.overflow = true;
			return;
		}
		const unavailable = reason instanceof ApiError && (reason.status === 404 || code === 'SE-MODEL-UNAVAILABLE' || code === 'SE-MODEL-NOT-FOUND');
		this.error = unavailable ? { kind: 'unavailable', message: message.error, code, model: message.model } : this.#problem(message.error, code, message.model);
	}

	// The model left memory while the message was on its way: the dialog offers to choose one, as when none is loaded.
	#problem(message: string, code: string | undefined, model: string | undefined): ChatError {
		return code === 'SE-REQ-MODEL-NOT-LOADED' ? { kind: 'unavailable', message: '', code } : { kind: 'engine', message, code, model };
	}

	#finish(conversation: Conversation): void {
		this.#end(conversation.id);
		engine.forgetAnswer(conversation.id, this.storage);
		void this.save(conversation);
	}

	#end(id: string): void {
		const { [id]: _, ...rest } = this.running;
		this.running = rest;
	}

	#templateReasoningByModel(conversation: Conversation): Record<string, ChatMessage['spark_reasoning']> {
		return (conversation.settings.sparkLastReasoning ?? {}) as Record<string, ChatMessage['spark_reasoning']>;
	}

	#lastTemplateReasoning(conversation: Conversation, model: string): ChatMessage['spark_reasoning'] {
		const settings = this.#templateReasoningByModel(conversation);
		return Object.hasOwn(settings, model) ? settings[model] : undefined;
	}

	#sparkContext(conversation: Conversation, path: readonly ChatMessage[], model: string, kit: ToolKit, settings: ChatSettings): string | undefined {
		if (!kit.context || !path.some((message) => message.role === 'user' && message.spark_meta)) return;
		const contexts = (conversation.settings.sparkContexts ?? {}) as Record<string, unknown>;
		const saved = Object.hasOwn(contexts, model) ? contexts[model] : undefined;
		if (typeof saved === 'string' && !isOldContext(saved)) return saved;
		const name = this.live.library?.models.find((item) => item.id === model)?.auto_name || model;
		const context = sparkInstructions(name, kit.knowledgeCutoff ?? '', settings.metaUser, settings.metaLocale);
		conversation.settings.sparkContexts = { ...contexts, [model]: context };
		return context;
	}

	async #readAhead(conversation: Conversation, model: string, kit: ToolKit): Promise<void> {
		if (this.unloading === model) return;
		const controller = new AbortController();
		this.#preEncode = controller;
		this.#background.set(controller, model);
		try {
			const settings = this.#settingsOf(conversation, model);
			const path = pathTo(conversation.messages, conversation.current);
			const props = await engine.modelProps(model);
			const previous = this.#lastTemplateReasoning(conversation, model);
			const reasoning = reasoningRequest(settings, props?.reasoning, kit.reasoning, previous, kit.depth);
			const sparkContext = this.#sparkContext(conversation, path, model, kit, settings);
			const body = await buildPreEncode(path, settings, { model, vision: kit.vision, hears: kit.audio, tools: kit.definitions, sparkContext, project: kit.project, reasoning }, this.readFile);
			await engine.preEncode(body, conversation.id, controller.signal);
		} finally {
			this.#background.delete(controller);
		}
	}

	// After a reload: answers that were not finished are read again from the engine, or go on with their tools (3.4).
	async resume(): Promise<void> {
		if (this.#resumed) return;
		this.#resumed = true;
		const pending = engine.pendingAnswers(this.storage);
		if (pending.length === 0) return;
		const sessions = await engine.lookupStreams(pending.filter((item) => !item.tools).map((item) => item.conversation));
		for (const answer of pending) {
			const session = answer.tools ? undefined : sessions.find((item) => item.conversation_id === answer.conversation || item.conversation_id.startsWith(answer.conversation + '::'));
			void this.#resumeOne(answer, session?.conversation_id ?? null);
		}
	}

	// The start of the window and the conversation that opens can both ask for it. One of them reads the answer, else its text
	// comes twice.
	async #resumeOne(answer: engine.PendingAnswer, stream: string | null, watches = true): Promise<void> {
		const id = answer.conversation;
		if (this.#busy(id) || this.#resuming.has(id)) return;
		this.#resuming.add(id);
		let watched = false;
		try {
			const release = await this.lock(id);
			if (release) await this.#takeUp(answer, stream, release);
			// Another window writes this answer. Its text shows here too, and that window saves it.
			else if (stream && watches) watched = await this.#watch(answer, stream);
		} finally {
			this.#resuming.delete(id);
		}
		if (watched) await this.#afterWatch(answer);
	}

	async #takeUp(answer: engine.PendingAnswer, stream: string | null, release: () => void): Promise<void> {
		if (!engine.pendingAnswers(this.storage).some((item) => item.conversation === answer.conversation && item.message === answer.message)) {
			// The other window ended it in the meantime.
			release();
			return;
		}
		let conversation: Conversation;
		try {
			conversation = await this.#loaded(answer.conversation);
		} catch {
			// The conversation is gone.
			engine.forgetAnswer(answer.conversation, this.storage);
			release();
			return;
		}
		const message = conversation.messages.find((item) => item.id === answer.message);
		if (message && stream) return this.#answer(conversation, { kind: 'replay', message: message.id, stream, kept: answer.kept ?? 0, started: answer.started }, release, { model: message.model || answer.model, load: false });
		const fresh = Date.now() - answer.started < RESUME_TOOLS_MS;
		const model = message?.model || answer.model;
		// Without its model the answer waits for the "continue" button.
		if (message && answer.tools && this.#afterClosing(conversation, message.id) && fresh && this.#runs(model)) return this.#answer(conversation, { kind: 'tools', message: message.id }, release, { model, load: false });
		// The engine no longer has the answer (it restarted, or too much time passed). What was saved stays, marked as stopped.
		engine.forgetAnswer(answer.conversation, this.storage);
		if (message) {
			message.finish ??= 'aborted';
			await this.save(conversation);
		}
		release();
	}

	// The window closed while tools ran. A tool that was running is never started again, as it may have done its work.
	// false: the conversation moved on to another answer.
	#afterClosing(conversation: Conversation, asked: string): boolean {
		const path = pathTo(conversation.messages, conversation.current);
		const results = resultsAfter(path, asked);
		for (const message of results) if (message.tool?.state === 'running') this.#settle(message, 'unknown', notRun.unknown);
		return path.at(-1)?.id === (results.at(-1)?.id ?? asked);
	}

	// true: the answer was read to its end.
	async #watch(answer: engine.PendingAnswer, stream: string): Promise<boolean> {
		try {
			const conversation = await this.#loaded(answer.conversation);
			if (this.isRunning(conversation.id) || !conversation.messages.some((item) => item.id === answer.message)) return false;
			const running = this.#begin(conversation.id, { message: answer.message, model: answer.model, started: answer.started, resumed: true, watching: true });
			await this.#replay(conversation, running, { kind: 'replay', message: answer.message, stream, kept: answer.kept ?? 0, started: answer.started });
			this.#end(conversation.id);
			return true;
		} catch {
			// The list reads the conversation again when the other window saves it.
			return false;
		}
	}

	// The other window saved the answer, perhaps with more after it.
	async #afterWatch({ conversation, message }: engine.PendingAnswer): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 1000));
		await this.refresh().catch(() => undefined);
		const next = engine.pendingAnswers(this.storage).find((item) => item.conversation === conversation);
		if (!next) return;
		if (next.message !== message) {
			if (this.current?.id === conversation) await this.#follow(conversation);
			return;
		}
		// Nobody saved it: the other window closed, such as this window before it loaded again. If it is still open, it keeps its lock.
		const sessions = next.tools ? [] : await engine.lookupStreams([conversation]).catch(() => []);
		await this.#resumeOne(next, sessions[0]?.conversation_id ?? null, false);
	}

	// The one-time import of the conversations of the old UI (3.2). The old database is only read.
	async importOld(): Promise<ImportResult | null> {
		const flag = this.live.ui?.values.chatImport;
		if (flag && typeof flag === 'object' && (flag as ImportResult).version === IMPORT_VERSION) return null;
		this.importing = true;
		try {
			const reader = (await hasOldDatabase()) ? await import('./import') : null;
			const old = (await reader?.readOldDatabase()) ?? null;
			const result: ImportResult = { conversations: 0, messages: 0, expectedConversations: old?.conversations.length ?? 0, expectedMessages: old ? reader!.countOldMessages(old.messages) : 0, failed: 0, version: IMPORT_VERSION };
			let added = 0;
			if (old && old.conversations.length > 0) result.backup = await this.#backupOld(old);
			for (const item of old?.conversations ?? []) {
				const { conversation, files } = reader!.mapConversation(
					item,
					(old?.messages ?? []).filter((message) => message.convId === item.id)
				);
				try {
					const ids: string[] = [];
					for (const file of files) {
						const blob = reader!.blobOf(file.dataUrl);
						ids.push((await api.uploadAttachment(blob, file.name)).id);
					}
					reader!.placeFiles(conversation, files, ids);
					await api.createConversation(conversation);
					result.conversations += 1;
					result.messages += conversation.messages.length;
				} catch (reason) {
					if (reason instanceof ApiError && reason.status === 409) {
						// Already imported, by this window before or by another one.
						try {
							added += await this.#addMissing(conversation, files);
							result.conversations += 1;
							result.messages += conversation.messages.length;
						} catch {
							result.failed += 1;
						}
					} else {
						result.failed += 1;
					}
				}
			}
			result.added = added;
			const settings = this.#oldSettings();
			const values: Record<string, unknown> = { chatImport: { at: Date.now(), ...result } };
			const stored = this.live.ui?.values.chat;
			if (settings && !(stored && typeof stored === 'object')) values.chat = settings;
			this.live.apply('ui', await api.setUiPreferences(values));
			if (result.expectedConversations > 0) this.imported = result;
			await this.refresh();
			return result;
		} catch (reason) {
			this.error = { kind: 'import', message: reason instanceof Error ? reason.message : String(reason) };
			return null;
		} finally {
			this.importing = false;
		}
	}

	// Writes the old conversations as they are, in the export format of the old UI, to the backups folder of the manager.
	// Settings > Privacy > Import reads the files back. The import does not start when the copy fails.
	async #backupOld(old: OldData): Promise<string> {
		let folder = '';
		let part: unknown[] = [];
		let bytes = 0;
		let number = 0;
		const flush = async () => {
			if (part.length === 0) return;
			number += 1;
			folder = (await api.backupLegacyConversations(part, number)).folder;
			part = [];
			bytes = 0;
		};
		for (const conv of old.conversations) {
			const item = { conv, messages: old.messages.filter((message) => message.convId === conv.id) };
			const size = new Blob([JSON.stringify(item)]).size;
			if (bytes > 0 && bytes + size > BACKUP_PART_BYTES) await flush();
			part.push(item);
			bytes += size;
		}
		await flush();
		return folder;
	}

	// A conversation that came over before: the messages written in the old UI since then are added to it, in their places in the tree.
	// Returns how many were added. A conversation deleted here for good stays deleted.
	async #addMissing(conversation: Omit<Conversation, 'revision'>, files: readonly PendingFile[]): Promise<number> {
		let stored: Conversation;
		try {
			stored = await api.getConversation(conversation.id);
		} catch (reason) {
			if (reason instanceof ApiError && reason.status === 404) return 0;
			throw reason;
		}
		const have = new Set(stored.messages.map((message) => message.id));
		const missing = conversation.messages.filter((message) => !have.has(message.id));
		if (missing.length === 0) return 0;
		const { blobOf, placeFiles } = await import('./import');
		const needed = files.filter((file) => missing.some((message) => message.id === file.message));
		const ids: string[] = [];
		for (const file of needed) ids.push((await api.uploadAttachment(blobOf(file.dataUrl), file.name)).id);
		placeFiles({ ...conversation, messages: missing }, needed, ids);
		const mapped = new Map(conversation.messages.map((message) => [message.id, message]));
		const messages = stored.messages.map((message) => {
			const children = (mapped.get(message.id)?.children ?? []).filter((child) => !message.children.includes(child));
			return children.length ? { ...message, children: [...message.children, ...children] } : message;
		});
		messages.push(...missing);
		const { revision, ...rest } = stored;
		const current = missing.some((message) => message.id === conversation.current) ? conversation.current : stored.current;
		await api.saveConversation(stored.id, { ...rest, messages, current, updated_at: Math.max(stored.updated_at, conversation.updated_at) }, revision);
		return missing.length;
	}

	// Settings > Privacy: the import of the old UI once more. A conversation that came over before keeps its id, so it is not doubled.
	async importOldAgain(): Promise<ImportResult | null> {
		this.live.apply('ui', await api.setUiPreferences({ chatImport: null }));
		return this.importOld();
	}

	#oldSettings(): Partial<ChatSettings> | null {
		try {
			const value: unknown = JSON.parse(this.storage?.getItem(OLD_SETTINGS_KEY) ?? 'null');
			if (!value || typeof value !== 'object') return null;
			const settings = importOldSettings(value as Record<string, unknown>);
			return Object.keys(settings).length ? settings : null;
		} catch {
			return null;
		}
	}

	// The messages shown now, from the first to the current leaf.
	get path(): ChatMessage[] {
		return this.current ? pathTo(this.current.messages, this.current.current) : [];
	}

	leaf(messageId: string): string {
		return this.current ? leafOf(this.current.messages, messageId) : messageId;
	}
}

const KEY = Symbol('chat');

export function setChat(store: ChatStore): ChatStore {
	setContext(KEY, store);
	return store;
}

export function useChat(): ChatStore {
	const store = getContext<ChatStore | undefined>(KEY);
	if (!store) throw new Error('useChat needs the root layout above it.');
	return store;
}
