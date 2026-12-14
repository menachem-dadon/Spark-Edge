// The chat of the new UI: the list of conversations, the open conversation, and the answers being written.
// Conversations live on the manager; this store keeps the open ones, saves every change with its revision,
// and comes back to an answer that was still being written when the window reloaded.
import { getContext, setContext } from 'svelte';
import { api, ApiError, attachmentUrl } from '$lib/api/client';
import type { LiveState } from '$lib/state/live.svelte';
import * as engine from './engine';
import { blobOf, countOldMessages, mapConversation, OLD_SETTINGS_KEY, placeFiles, readOldDatabase } from './import';
import { buildPreEncode, buildRequest } from './request';
import { chatDefaults, effectiveSettings, importOldSettings, readSettings, type ChatSettings } from './settings';
import { mergeToolCalls, readChat, readSse, textChunks, type StreamEvent } from './stream';
import { appendMessage, leafOf, newId, pathTo, switchVersion, titleFrom } from './tree';
import type { Attachment, ChatMessage, Conversation, ConversationSummary } from './types';

export type Phase = 'waiting' | 'reading' | 'thinking' | 'writing';

export interface Running {
	message: string;
	model: string;
	phase: Phase;
	// How much of the question the engine has read, 0 to 1, and the tokens behind it (without the cached part).
	progress: number;
	done: number;
	total: number;
	// Pieces of the answer so far; the engine sends about one token in each.
	tokens: number;
	started: number;
	controller: AbortController;
	// The paging counter of the model when the answer started, to tell how much this answer read from the drive.
	driveStart: number | null;
	resumed: boolean;
}

export interface ChatError {
	kind: 'engine' | 'unavailable' | 'save' | 'import';
	message: string;
	code?: string;
	model?: string;
}

export interface ImportResult {
	conversations: number;
	messages: number;
	expectedConversations: number;
	expectedMessages: number;
	failed: number;
}

// What the one viewer of the chat screen shows: an HTML preview, an enlarged diagram, or an attached file.
export type Viewer = { kind: 'html'; code: string } | { kind: 'diagram'; svg: string } | { kind: 'file'; attachment: Attachment };

export interface Draft {
	model: string;
	settings: Record<string, unknown>;
}

const SAVE_KEYS = ['name', 'created_at', 'updated_at', 'pinned', 'model', 'settings', 'current', 'messages'] as const;

function payload(conversation: Conversation): Omit<Conversation, 'revision'> {
	const result: Record<string, unknown> = { id: conversation.id };
	for (const key of SAVE_KEYS) result[key] = $state.snapshot(conversation[key]);
	if (conversation.forked_from) result.forked_from = conversation.forked_from;
	return result as unknown as Omit<Conversation, 'revision'>;
}

function reactive<T>(value: T): T {
	const state = $state(value);
	return state;
}

export class ChatStore {
	list = $state<ConversationSummary[]>([]);
	listLoaded = $state(false);
	current = $state<Conversation | null>(null);
	draft = $state<Draft>({ model: '', settings: {} });
	running = $state<Record<string, Running>>({});
	error = $state<ChatError | null>(null);
	importing = $state(false);
	imported = $state<ImportResult | null>(null);
	// The model picker at the top of the chat is open (a dialog can open it to choose another model).
	pickerOpen = $state(false);
	// Conversations open as tabs above the chat (2.5), newest last.
	tabs = $state<string[]>([]);
	// Conversations in the recycle bin, for the count at the foot of the list.
	trashCount = $state(0);
	inspectorOpen = $state(true);
	viewer = $state<Viewer | null>(null);
	listError = $state<string | null>(null);
	readonly #cache = new Map<string, Conversation>();
	readonly #saving = new Map<string, Promise<void>>();
	readonly #files = new Map<string, Promise<string>>();
	#preEncode: AbortController | null = null;
	#listRevision = -1;
	#started = false;
	#leaving = false;
	#resumed = false;

	constructor(
		readonly live: LiveState,
		readonly storage: Storage | undefined = globalThis.localStorage
	) {}

	// The defaults of Settings > Chat, kept by the manager with the UI preferences.
	get defaults(): ChatSettings {
		return readSettings(this.live.ui?.values.chat);
	}

	// The settings of the open conversation, or of the new chat.
	get settings(): ChatSettings {
		return effectiveSettings(this.defaults, this.current?.settings ?? this.draft.settings);
	}

	async saveDefaults(patch: Partial<ChatSettings>): Promise<void> {
		const stored = this.live.ui?.values.chat;
		const base = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
		const next: Record<string, unknown> = { ...base, ...patch };
		for (const [key, value] of Object.entries(next)) if (value === chatDefaults[key as keyof ChatSettings]) delete next[key];
		this.live.apply('ui', await api.setUiPreferences({ chat: next }));
	}

	// The model of the open conversation, or the one a new chat would use.
	get model(): string {
		const chosen = this.current?.model || this.draft.model;
		if (chosen) return chosen;
		const fallback = this.live.application?.default_model;
		if (fallback) return fallback;
		const loaded = this.live.models.find((model) => model.status?.value === 'loaded');
		if (loaded) return loaded.id;
		return this.live.library?.models.find((model) => model.available && !model.draft_only)?.id ?? '';
	}

	isRunning(id: string | undefined): boolean {
		return id !== undefined && id in this.running;
	}

	// The list, newest first. Called again when another window changes a conversation.
	async refresh(): Promise<void> {
		const revision = this.live.conversations;
		let result;
		try {
			const [live, trash] = await Promise.all([api.listConversations(), api.listConversations('', true)]);
			result = live;
			this.trashCount = trash.conversations.length;
			this.listError = null;
		} catch (reason) {
			this.listError = reason instanceof Error ? reason.message : String(reason);
			return;
		}
		this.list = result.conversations;
		this.listLoaded = true;
		this.#listRevision = revision;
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
		globalThis.addEventListener?.('beforeunload', () => (this.#leaving = true));
		await this.refresh();
		await this.resume();
		await this.importOld();
	}

	// Reads the list again when the live revision moved past the one this window read.
	async sync(): Promise<void> {
		if (this.live.conversations !== this.#listRevision) await this.refresh();
	}

	async #reload(id: string): Promise<Conversation> {
		const fresh = reactive(await api.getConversation(id));
		this.#cache.set(id, fresh);
		if (this.current?.id === id) this.current = fresh;
		return fresh;
	}

	async open(id: string): Promise<boolean> {
		let conversation = this.#cache.get(id);
		if (!conversation) {
			try {
				conversation = await this.#reload(id);
			} catch (reason) {
				if (reason instanceof ApiError && reason.status === 404) return false;
				throw reason;
			}
		}
		this.current = conversation;
		if (!this.tabs.includes(id)) this.tabs = [...this.tabs, id].slice(-6);
		return true;
	}

	closeTab(id: string): string | null {
		const index = this.tabs.indexOf(id);
		this.tabs = this.tabs.filter((item) => item !== id);
		return this.tabs[Math.max(0, index - 1)] ?? null;
	}

	startNew(model = ''): void {
		this.current = null;
		this.draft = { model, settings: {} };
	}

	// The current conversation stays in memory when the screen shows the new chat, so its answer keeps writing.
	close(): void {
		this.current = null;
	}

	// Sends a message: creates the conversation when it is new, adds the message and an empty answer, and writes it.
	async send(text: string, extra: Attachment[] = []): Promise<string | null> {
		const content = text.trim();
		if (!content && extra.length === 0) return null;
		let conversation = this.current;
		if (conversation && this.isRunning(conversation.id)) return null;
		const model = this.model;
		if (!model) {
			this.error = { kind: 'unavailable', message: '' };
			return null;
		}
		if (!this.#available(model)) {
			this.error = { kind: 'unavailable', message: '', model };
			return null;
		}
		if (!conversation) {
			try {
				const created = await api.createConversation({ name: titleFrom(content || extra[0]?.name || ''), model, settings: $state.snapshot(this.draft.settings), messages: [], current: null });
				conversation = reactive(created);
				this.#cache.set(created.id, conversation);
				this.current = conversation;
				this.tabs = [...this.tabs, created.id].slice(-6);
				this.draft = { model: '', settings: {} };
			} catch (reason) {
				this.#saveError(reason);
				return null;
			}
		}
		const user: ChatMessage = { id: newId(), parent: conversation.current, children: [], role: 'user', content, created_at: Date.now() };
		if (extra.length) user.extra = extra;
		const answer: ChatMessage = { id: newId(), parent: user.id, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
		conversation.messages = appendMessage(appendMessage(conversation.messages, user), answer);
		conversation.current = answer.id;
		if (!conversation.name) conversation.name = titleFrom(content || extra[0]?.name || '');
		conversation.model = model;
		void this.save(conversation);
		void this.#write(conversation, answer.id, false);
		void this.refresh().catch(() => undefined);
		return conversation.id;
	}

	// A new version of an answer, next to the old one.
	async regenerate(messageId: string): Promise<void> {
		const conversation = this.current;
		const old = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !old || old.role !== 'assistant' || this.isRunning(conversation.id)) return;
		const model = this.model;
		const answer: ChatMessage = { id: newId(), parent: old.parent, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
		conversation.messages = appendMessage(conversation.messages, answer);
		conversation.current = answer.id;
		void this.save(conversation);
		await this.#write(conversation, answer.id, false);
	}

	// Edits a message. send: a new version of the message is sent and answered (a branch); otherwise the
	// message changes in place and nothing is sent.
	async edit(messageId: string, text: string, send: boolean): Promise<void> {
		const conversation = this.current;
		const old = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !old || this.isRunning(conversation.id)) return;
		if (!send || old.role !== 'user') {
			old.content = text;
			void this.save(conversation);
			return;
		}
		const model = this.model;
		const user: ChatMessage = { id: newId(), parent: old.parent, children: [], role: 'user', content: text.trim(), created_at: Date.now() };
		if (old.extra?.length) user.extra = $state.snapshot(old.extra);
		const answer: ChatMessage = { id: newId(), parent: user.id, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
		conversation.messages = appendMessage(appendMessage(conversation.messages, user), answer);
		conversation.current = answer.id;
		void this.save(conversation);
		await this.#write(conversation, answer.id, false);
	}

	// Asks the model to go on with an answer that stopped in the middle (3.10).
	async continueAnswer(messageId: string): Promise<void> {
		const conversation = this.current;
		const message = conversation?.messages.find((item) => item.id === messageId);
		if (!conversation || !message || message.role !== 'assistant' || this.isRunning(conversation.id)) return;
		await this.#write(conversation, messageId, true);
	}

	showVersion(messageId: string, step: -1 | 1): void {
		const conversation = this.current;
		if (!conversation || this.isRunning(conversation.id)) return;
		const leaf = switchVersion(conversation.messages, messageId, step);
		if (!leaf) return;
		conversation.current = leaf;
		void this.save(conversation);
	}

	stop(id = this.current?.id): void {
		if (!id) return;
		const running = this.running[id];
		if (!running) return;
		running.controller.abort();
		void engine.stopStream(id);
	}

	// Ends the thinking of the answer being written, so the model answers now.
	async endThinking(): Promise<boolean> {
		const conversation = this.current;
		const running = conversation ? this.running[conversation.id] : undefined;
		const message = conversation?.messages.find((item) => item.id === running?.message);
		if (!running || !message?.completion_id) return false;
		return engine.endThinking(message.completion_id, running.model);
	}

	async setModel(model: string): Promise<void> {
		if (!this.current) {
			this.draft.model = model;
			return;
		}
		this.current.model = model;
		await this.save(this.current);
	}

	async setConversationSettings(patch: Record<string, unknown>): Promise<void> {
		if (!this.current) {
			this.draft.settings = { ...this.draft.settings, ...patch };
			return;
		}
		this.current.settings = { ...this.current.settings, ...patch };
		await this.save(this.current);
	}

	async resetConversationSettings(): Promise<void> {
		if (!this.current) {
			this.draft.settings = {};
			return;
		}
		this.current.settings = {};
		await this.save(this.current);
	}

	async rename(id: string, name: string): Promise<void> {
		await this.#patch(id, { name: name.trim() });
	}

	async pin(id: string, pinned: boolean): Promise<void> {
		await this.#patch(id, { pinned });
	}

	async #patch(id: string, changes: { name?: string; pinned?: boolean }): Promise<void> {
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
			open.revision = summary.revision;
		}
		this.list = this.list.map((item) => (item.id === id ? { ...item, ...summary } : item));
	}

	// To the recycle bin. The toast that follows can bring it back with restore.
	async remove(id: string): Promise<void> {
		this.stop(id);
		await this.#saving.get(id);
		await api.deleteConversation(id);
		this.#cache.delete(id);
		this.tabs = this.tabs.filter((item) => item !== id);
		if (this.current?.id === id) this.current = null;
		this.list = this.list.filter((item) => item.id !== id);
	}

	async restore(id: string): Promise<void> {
		await api.restoreConversation(id);
		await this.refresh();
	}

	async search(query: string): Promise<ConversationSummary[]> {
		return (await api.listConversations(query.trim())).conversations;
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
		return Boolean(this.live.library?.models.find((item) => item.id === model)?.mmproj);
	}

	#driveBytes(model: string): number | null {
		return this.live.metrics?.models[model]?.paging?.bytes_read ?? null;
	}

	// Writes an answer: sends the request and applies the stream to the message as it arrives.
	async #write(conversation: Conversation, messageId: string, continueLast: boolean): Promise<void> {
		const message = conversation.messages.find((item) => item.id === messageId);
		if (!message) return;
		this.#preEncode?.abort();
		const model = message.model || this.model;
		const settings = effectiveSettings(this.defaults, conversation.settings);
		const controller = new AbortController();
		const running: Running = { message: messageId, model, phase: 'waiting', progress: 0, done: 0, total: 0, tokens: 0, started: Date.now(), controller, driveStart: this.#driveBytes(model), resumed: false };
		this.running = { ...this.running, [conversation.id]: running };
		message.finish = null;
		delete message.error;
		if (!continueLast) {
			message.content = '';
			delete message.reasoning;
		}
		engine.rememberAnswer({ conversation: conversation.id, message: messageId, model, started: running.started, kept: continueLast ? message.content.length : 0 }, this.storage);
		try {
			const path = pathTo(conversation.messages, continueLast ? messageId : message.parent);
			const props = await engine.modelProps(model);
			const body = await buildRequest(path, settings, { model, vision: this.#vision(model, props), continueLast }, this.readFile);
			const stream = await engine.startAnswer(body, conversation.id, controller.signal);
			await this.#apply(conversation, message, stream, controller.signal, continueLast ? message.content : '');
			if (settings.preEncode && message.finish === 'stop') void this.#readAhead(conversation, model);
		} catch (reason) {
			if (!controller.signal.aborted) await this.#stillHere();
			this.#failed(message, reason, controller.signal.aborted);
		} finally {
			this.#finish(conversation, running);
		}
	}

	async #apply(conversation: Conversation, message: ChatMessage, stream: ReadableStream<Uint8Array>, signal: AbortSignal, base: string): Promise<void> {
		const running = this.running[conversation.id];
		let thinkingSince: number | null = null;
		message.content = base;
		for await (const event of readChat(readSse(textChunks(stream)))) {
			if (signal.aborted) break;
			this.#event(message, running, event, (now) => {
				if (thinkingSince === null) thinkingSince = now;
				return thinkingSince;
			});
		}
		if (message.finish) return;
		// The engine always ends an answer with a reason. Without one the connection broke, and the text is a part of it.
		if (!signal.aborted) await this.#stillHere();
		message.finish = 'aborted';
	}

	// The requests of a window that reloads or closes break off a moment before it goes, while the engine keeps writing.
	// That is not an error: the window that opens next reads the rest (resume). So wait here, and only a window that
	// stayed after all goes on to say that the answer stopped.
	async #stillHere(): Promise<void> {
		if (!this.#leaving) return;
		await new Promise((resolve) => setTimeout(resolve, 4000));
		this.#leaving = false;
	}

	#event(message: ChatMessage, running: Running | undefined, event: StreamEvent, thinking: (now: number) => number): void {
		const now = Date.now();
		switch (event.type) {
			case 'meta':
				if (event.id) message.completion_id = event.id;
				if (event.model) message.model = event.model;
				break;
			case 'progress':
				if (running) {
					// "processed" counts the cached tokens too; only the rest is read now.
					running.phase = 'reading';
					running.done = Math.max(0, event.processed - event.cache);
					running.total = Math.max(0, event.total - event.cache);
					running.progress = running.total > 0 ? Math.min(1, running.done / running.total) : 1;
				}
				break;
			case 'delta':
				if (message.first_token_ms === undefined && running && !running.resumed) message.first_token_ms = now - running.started;
				if (running && (event.content || event.reasoning)) running.tokens += 1;
				if (event.reasoning) {
					const since = thinking(now);
					message.reasoning = (message.reasoning ?? '') + event.reasoning;
					message.thinking_ms = now - since;
					if (running) running.phase = 'thinking';
				}
				if (event.content) {
					message.content += event.content;
					if (running) running.phase = 'writing';
				}
				if (event.toolCalls.length) message.tool_calls = mergeToolCalls(message.tool_calls ?? [], event.toolCalls);
				break;
			case 'done':
				if (event.timings) message.timings = event.timings;
				message.finish = event.finishReason === 'length' ? 'length' : event.finishReason === 'tool_calls' ? 'tool_calls' : 'stop';
				break;
			case 'error':
				message.finish = 'error';
				message.error = event.message;
				this.error = { kind: 'engine', message: event.message, code: event.code, model: running?.model };
				break;
		}
	}

	#failed(message: ChatMessage, reason: unknown, aborted: boolean): void {
		if (aborted) {
			message.finish = 'aborted';
			return;
		}
		message.finish = 'error';
		message.error = reason instanceof Error ? reason.message : String(reason);
		const code = reason instanceof ApiError ? reason.code : undefined;
		const unavailable = reason instanceof ApiError && (reason.status === 404 || code === 'SE-MODEL-UNAVAILABLE' || code === 'SE-MODEL-NOT-FOUND');
		this.error = { kind: unavailable ? 'unavailable' : 'engine', message: message.error, code, model: message.model };
	}

	#finish(conversation: Conversation, running: Running): void {
		const message = conversation.messages.find((item) => item.id === running.message);
		const end = this.#driveBytes(running.model);
		if (message && running.driveStart !== null && end !== null && end >= running.driveStart) {
			const hit = this.live.metrics?.models[running.model]?.paging?.cache_hit_rate;
			message.timings = { ...(message.timings ?? {}), drive_bytes: end - running.driveStart, ...(hit === undefined ? {} : { expert_hit_rate: hit }) };
		}
		const { [conversation.id]: _, ...rest } = this.running;
		this.running = rest;
		engine.forgetAnswer(conversation.id, this.storage);
		void this.save(conversation);
	}

	async #readAhead(conversation: Conversation, model: string): Promise<void> {
		const controller = new AbortController();
		this.#preEncode = controller;
		const settings = effectiveSettings(this.defaults, conversation.settings);
		const props = await engine.modelProps(model);
		const body = await buildPreEncode(pathTo(conversation.messages, conversation.current), settings, { model, vision: this.#vision(model, props) }, this.readFile);
		await engine.preEncode(body, controller.signal);
	}

	// After a reload: answers this window started and did not see end are read again from the engine (3.4).
	async resume(): Promise<void> {
		if (this.#resumed) return;
		this.#resumed = true;
		const pending = engine.pendingAnswers(this.storage);
		if (pending.length === 0) return;
		const sessions = await engine.lookupStreams(pending.map((item) => item.conversation));
		for (const answer of pending) {
			const session = sessions.find((item) => item.conversation_id === answer.conversation || item.conversation_id.startsWith(answer.conversation + '::'));
			if (!session) {
				void this.#lostAnswer(answer);
				continue;
			}
			void this.#resumeOne(answer, session.conversation_id);
		}
	}

	// The engine no longer has the answer (it restarted, or too much time passed). What was saved stays, marked as stopped.
	async #lostAnswer(answer: engine.PendingAnswer): Promise<void> {
		engine.forgetAnswer(answer.conversation, this.storage);
		try {
			const conversation = this.#cache.get(answer.conversation) ?? (await this.#reload(answer.conversation));
			const message = conversation.messages.find((item) => item.id === answer.message);
			if (!message || message.finish) return;
			message.finish = 'aborted';
			await this.save(conversation);
		} catch {
			// The conversation is gone too.
		}
	}

	async #resumeOne(answer: engine.PendingAnswer, streamId: string): Promise<void> {
		let conversation: Conversation;
		try {
			conversation = this.#cache.get(answer.conversation) ?? (await this.#reload(answer.conversation));
		} catch {
			engine.forgetAnswer(answer.conversation, this.storage);
			return;
		}
		const message = conversation.messages.find((item) => item.id === answer.message);
		if (!message) {
			engine.forgetAnswer(answer.conversation, this.storage);
			return;
		}
		const controller = new AbortController();
		const running: Running = { message: message.id, model: answer.model, phase: 'waiting', progress: 0, done: 0, total: 0, tokens: 0, started: answer.started, controller, driveStart: null, resumed: true };
		this.running = { ...this.running, [conversation.id]: running };
		try {
			const stream = await engine.replayStream(streamId, controller.signal);
			if (!stream) {
				message.finish ??= 'aborted';
				return;
			}
			const kept = answer.kept ?? 0;
			message.finish = null;
			if (kept === 0) {
				delete message.reasoning;
				delete message.first_token_ms;
			}
			await this.#apply(conversation, message, stream, controller.signal, message.content.slice(0, kept));
		} catch (reason) {
			if (!controller.signal.aborted) await this.#stillHere();
			this.#failed(message, reason, controller.signal.aborted);
		} finally {
			this.#finish(conversation, running);
		}
	}

	// The one-time import of the conversations of the old UI (3.2). The old database is only read.
	async importOld(): Promise<ImportResult | null> {
		const flag = this.live.ui?.values.chatImport;
		if (flag && typeof flag === 'object') return null;
		this.importing = true;
		try {
			const old = await readOldDatabase();
			const result: ImportResult = { conversations: 0, messages: 0, expectedConversations: old?.conversations.length ?? 0, expectedMessages: old ? countOldMessages(old.messages) : 0, failed: 0 };
			for (const item of old?.conversations ?? []) {
				const { conversation, files } = mapConversation(
					item,
					(old?.messages ?? []).filter((message) => message.convId === item.id)
				);
				try {
					const ids: string[] = [];
					for (const file of files) {
						const blob = blobOf(file.dataUrl);
						ids.push((await api.uploadAttachment(blob, file.name)).id);
					}
					placeFiles(conversation, files, ids);
					await api.createConversation(conversation);
					result.conversations += 1;
					result.messages += conversation.messages.length;
				} catch (reason) {
					if (reason instanceof ApiError && reason.status === 409) {
						// Already imported, by this window before or by another one.
						result.conversations += 1;
						result.messages += conversation.messages.length;
					} else {
						result.failed += 1;
					}
				}
			}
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
