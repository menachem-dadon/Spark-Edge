// One question to two models. Both answers are versions under the same message, and after that each model goes on in its own
// branch. The models answer in turns, and side by side when the user loads both. A comparison uses no tools.
import { api, ApiError } from '$lib/api/client';
import type { CompareFit } from '$lib/api/types';
import { canHear, canSee, isLoaded, runtimeStatus } from '$lib/features/models/model-info';
import type { ChatStore } from './chat.svelte';
import { CONTEXT_CODE } from './compactor';
import { COMPARE_KEY, readComparison, type SavedComparison } from './comparison';
import * as engine from './engine';
import type { Capability } from './files';
import { messageMeta } from './message-meta';
import { ReasoningTimer } from './reasoning';
import { applyEvent, driveBytes, measureDrive, newRunning, type Running } from './running';
import { readChat, readSse, textChunks } from './stream';
import { appendMessage, newId, openingWords, pathTo, titleFrom } from './tree';
import type { Attachment, ChatMessage, Conversation } from './types';

// Why nothing was sent.
export type Refusal = { kind: 'models' | 'other' } | { kind: 'missing' | 'vision'; model: string };

// What went wrong in an answer, for a text in the language of the user. Everything else is the text of the engine.
export const LOAD_FAILED = 'The model did not load.';
export const NO_CONTEXT = 'The conversation does not fit in the context of the model.';

const LOOK_MS = 150;
const FIT_MS = 4000;
const RETRY_MS = 1500;
// A model that was asked to load and is still not on its way after this long will not come.
const GONE_MS = 4000;
// The model is busy, or its new settings wait for an answer: the load is asked again.
const WAITS = new Set(['SE-BUSY-SWAP', 'SE-BUSY-LIMIT', 'SE-BUSY-ACTIVE-REQUESTS', 'SE-BUSY-UNLOADING', 'SE-ENGINE-STARTING']);

function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
	});
}

export class Side {
	model = $state('');
	// The last answer of this model.
	answer = $state('');
	// waiting: the other model goes first. loading: it loads. beside: it loads next to the other one. writing: see running.
	step = $state<'' | 'waiting' | 'loading' | 'beside' | 'writing'>('');
	running = $state<Running | null>(null);
	// Who keeps the model that has to leave before this one loads.
	blocked = $state<{ model: string; name: string } | null>(null);

	constructor(model: string, answer = '') {
		this.model = model;
		this.answer = answer;
	}
}

export class Comparison {
	readonly sides: readonly [Side, Side];
	conversation = $state<Conversation | null>(null);
	running = $state(false);
	// The user asked for both models in memory. It holds for the next questions too.
	together = $state(false);
	// Both models could not stay in memory, so the answers went on in turns.
	fellBack = $state<'' | 'memory' | 'failed'>('');
	// Whether the model that waits has room next to the one that answers. null: not known yet.
	fit = $state<CompareFit | null>(null);
	#controller = new AbortController();

	constructor(
		readonly chat: ChatStore,
		saved: SavedComparison,
		conversation: Conversation | null = null,
		together = false
	) {
		this.sides = [new Side(saved.models[0], saved.answers[0]), new Side(saved.models[1], saved.answers[1])];
		this.conversation = conversation;
		this.together = together;
	}

	message(id: string): ChatMessage | undefined {
		return this.conversation?.messages.find((item) => item.id === id);
	}

	// The messages of one model, from the first question to its last answer.
	path(side: Side): ChatMessage[] {
		return this.conversation && side.answer ? pathTo(this.conversation.messages, side.answer) : [];
	}

	#loaded(side: Side): boolean {
		return isLoaded(runtimeStatus(this.chat.live.models, side.model));
	}

	get bothLoaded(): boolean {
		return this.sides.every((side) => this.#loaded(side));
	}

	// What both models can take. A picture that only one of them sees is no fair question.
	get can(): Capability {
		const entry = (model: string) => this.chat.live.library?.models.find((item) => item.id === model);
		const both = (able: (model: string) => boolean) => this.sides.every((side) => able(side.model));
		const vision = both((model) => engine.lastProps(model)?.vision ?? canSee(entry(model)));
		return { vision, video: vision, audio: both((model) => engine.lastProps(model)?.audio ?? canHear(entry(model))) };
	}

	#refuses(extra: readonly Attachment[]): Refusal | null {
		const [first, second] = this.sides;
		if (!first.model || !second.model || first.model === second.model) return { kind: 'models' };
		for (const { model } of this.sides) {
			const entry = this.chat.live.library?.models.find((item) => item.id === model);
			if (!entry?.available || entry.missing) return { kind: 'missing', model };
			const picture = extra.some((file) => file.type === 'image' || (file.type === 'pdf' && file.pages?.length && !file.text));
			if (picture && !(engine.lastProps(model)?.vision ?? canSee(entry))) return { kind: 'vision', model };
		}
		return this.chat.compare.otherRuns(this) ? { kind: 'other' } : null;
	}

	// Sends a question to both models. Returns the id of the conversation, or null when nothing was sent.
	async send(text: string, extra: Attachment[]): Promise<string | null> {
		const content = text.trim();
		if (this.running || (!content && extra.length === 0)) return null;
		const refusal = this.#refuses(extra);
		if (refusal) {
			this.chat.compare.refusal = refusal;
			return null;
		}
		this.running = true;
		let release: (() => void) | null = null;
		try {
			const name = titleFrom(openingWords(content, extra));
			const conversation = this.conversation ?? (await this.chat.create(name, this.sides[0].model, { [COMPARE_KEY]: this.#saved() }, (created) => this.chat.compare.keep(this, created)));
			release = await this.chat.claim(conversation.id);
			if (!release) return null;
			const ask = (parent: string | null): ChatMessage => ({ id: newId(), parent, children: [], role: 'user', content, created_at: Date.now(), spark_meta: messageMeta(new Date(), globalThis.navigator?.onLine), ...(extra.length ? { extra } : {}) });
			const add = (message: ChatMessage) => {
				conversation.messages = appendMessage(conversation.messages, message);
				return message.id;
			};
			const [first, second] = this.sides;
			// The first question is one message with both answers under it. The next ones go to the branch of each model.
			const shared = first.answer || second.answer ? null : add(ask(null));
			for (const side of this.sides) side.answer = add({ id: newId(), parent: shared ?? add(ask(side.answer || null)), children: [], role: 'assistant', content: '', model: side.model, created_at: Date.now() });
			if (!conversation.name) conversation.name = name;
			// The model that is in memory goes first.
			void this.#run(this.#loaded(second) && !this.#loaded(first) ? [second, first] : [first, second], release);
			void this.chat.refresh().catch(() => undefined);
			return conversation.id;
		} catch (reason) {
			release?.();
			this.chat.error = { kind: 'save', message: reason instanceof Error ? reason.message : String(reason) };
			return null;
		} finally {
			if (!release) this.running = false;
		}
	}

	// Writes the last answer of one model again, after it failed or stopped.
	async retry(side: Side): Promise<void> {
		if (this.running || !this.message(side.answer)) return;
		await this.#alone(side);
	}

	// Another model in one of the columns. The last question goes to it too, as a new version next to the answer that was there.
	async choose(side: Side, model: string): Promise<void> {
		if (this.running || model === side.model) return;
		const before = side.model;
		side.model = model;
		this.fit = null;
		const old = this.message(side.answer);
		if (!old) return this.#save();
		const sent = await this.#alone(side, () => {
			const answer: ChatMessage = { id: newId(), parent: old.parent, children: [], role: 'assistant', content: '', model, created_at: Date.now() };
			this.conversation!.messages = appendMessage(this.conversation!.messages, answer);
			side.answer = answer.id;
		});
		if (!sent) side.model = before;
	}

	// false: nothing was sent.
	async #alone(side: Side, prepare?: () => void): Promise<boolean> {
		const refusal = this.#refuses(this.path(side).findLast((message) => message.role === 'user')?.extra ?? []);
		if (refusal || !this.conversation) {
			this.chat.compare.refusal = refusal;
			return false;
		}
		this.running = true;
		const release = await this.chat.claim(this.conversation.id);
		if (!release) {
			this.running = false;
			return false;
		}
		prepare?.();
		await this.#run([side], release);
		return true;
	}

	stop(): void {
		if (!this.running) return;
		this.#controller.abort();
		for (const side of this.sides) if (side.running) void engine.stopStream(this.#stream(side));
	}

	#saved(): SavedComparison {
		const [first, second] = this.sides;
		return { models: [first.model, second.model], answers: [first.answer, second.answer] };
	}

	#save(): void {
		const { conversation } = this;
		if (!conversation) return;
		conversation.settings = { ...conversation.settings, [COMPARE_KEY]: this.#saved() };
		conversation.current = this.sides[0].answer || conversation.current;
		void this.chat.save(conversation);
	}

	// The engine keeps each of the two answers under an address of its own.
	#stream(side: Side): string {
		return `${this.conversation?.id}.${this.sides.indexOf(side) + 1}`;
	}

	async #run(sides: Side[], release: () => void): Promise<void> {
		this.#controller = new AbortController();
		const { signal } = this.#controller;
		this.running = true;
		this.fellBack = '';
		this.fit = null;
		for (const side of sides) {
			side.step = 'waiting';
			const message = this.message(side.answer);
			if (message) Object.assign(message, { content: '', finish: null, reasoning: undefined, error: undefined, timings: undefined, thinking_ms: undefined, first_token_ms: undefined, load_ms: undefined });
		}
		this.#save();
		try {
			const [one, two] = sides;
			if (one && !two) await this.#next(one, signal);
			const first = one ? this.#write(one, signal) : Promise.resolve();
			if (one && two) {
				if (!(await this.#beside(one, two, first, signal))) await first;
				await this.#write(two, signal);
			}
			await first;
		} finally {
			this.running = false;
			this.#save();
			release();
		}
	}

	// One answer again, or another model: it loads next to the other column when the user asked for both in memory.
	async #next(side: Side, signal: AbortSignal): Promise<void> {
		const other = this.sides[side === this.sides[0] ? 1 : 0];
		while (this.together && this.#loaded(other) && !this.#loaded(side) && !signal.aborted) {
			if ((await this.#loadBeside(other, side, signal)) !== null) return;
		}
	}

	// Waits for the turn of the second model, or loads it next to the first one when the user asked for it. true: both are loaded.
	async #beside(one: Side, two: Side, first: Promise<void>, signal: AbortSignal): Promise<boolean> {
		let ended = false;
		void first.then(() => (ended = true));
		let looked = 0;
		while (!signal.aborted) {
			if (this.bothLoaded) {
				// The manager divides the processor between them.
				await api.startCompare(one.model, two.model).catch(() => undefined);
				return true;
			}
			if (this.together && this.#loaded(one)) {
				const started = await this.#loadBeside(one, two, signal);
				if (started !== null) return started;
			}
			if (ended) return false;
			if (!this.together && this.#loaded(one) && Date.now() - looked >= FIT_MS) {
				looked = Date.now();
				this.fit = await api.compareFit(one.model, two.model).catch(() => null);
			}
			await pause(LOOK_MS, signal);
		}
		return false;
	}

	// null: not now, as new settings of the model wait for the first answer.
	async #loadBeside(one: Side, two: Side, signal: AbortSignal): Promise<boolean | null> {
		const started = Date.now();
		try {
			two.step = 'beside';
			await api.startCompare(one.model, two.model);
			this.chat.live.markModel(two.model, 'loading');
			await this.#arrive(two, signal);
			this.#took(two, started);
			return true;
		} catch (reason) {
			two.step = 'waiting';
			if (signal.aborted) return false;
			if (reason instanceof ApiError && WAITS.has(reason.code ?? '')) {
				await pause(RETRY_MS, signal);
				return null;
			}
			this.together = false;
			this.fellBack = reason instanceof ApiError && reason.code === 'SE-LOAD-NO-ROOM' ? 'memory' : 'failed';
			await api.endCompare().catch(() => undefined);
			return false;
		}
	}

	#took(side: Side, started: number): void {
		const message = this.message(side.answer);
		if (message) message.load_ms = Date.now() - started;
		// It may have another context size now.
		engine.forgetProps(side.model);
	}

	// Loads the model of this column. A model that must leave first may be busy with an agent or another window, so it waits.
	async #load(side: Side, signal: AbortSignal): Promise<void> {
		if (this.#loaded(side)) return;
		side.step = 'loading';
		let started = Date.now();
		while (runtimeStatus(this.chat.live.models, side.model) !== 'loading') {
			signal.throwIfAborted();
			started = Date.now();
			try {
				await api.loadModel(side.model);
				this.chat.live.markModel(side.model, 'loading');
				break;
			} catch (reason) {
				if (!(reason instanceof ApiError) || !WAITS.has(reason.code ?? '')) throw reason;
				const text = (key: string) => (typeof reason.details[key] === 'string' ? (reason.details[key] as string) : '');
				side.blocked = { model: text('busy_model'), name: text('name') };
				await pause(RETRY_MS, signal);
			}
		}
		side.blocked = null;
		await this.#arrive(side, signal);
		this.#took(side, started);
	}

	async #arrive(side: Side, signal: AbortSignal): Promise<void> {
		let gone = 0;
		for (;;) {
			signal.throwIfAborted();
			const status = runtimeStatus(this.chat.live.models, side.model);
			if (isLoaded(status)) return;
			if (status === 'loading') gone = 0;
			else gone ||= Date.now();
			if (status === 'failed' || (gone && Date.now() - gone > GONE_MS)) throw new Error(LOAD_FAILED);
			await pause(LOOK_MS, signal);
		}
	}

	// One answer from its load to its end. It never throws: what went wrong is in the message.
	async #write(side: Side, signal: AbortSignal): Promise<void> {
		const message = this.message(side.answer);
		const { conversation } = this;
		if (!message || !conversation) return;
		try {
			signal.throwIfAborted();
			await this.#load(side, signal);
			side.running = newRunning({ message: message.id, model: side.model, driveStart: driveBytes(this.chat.live, side.model) });
			side.step = 'writing';
			const { body, seconds } = await this.chat.compareBody(conversation, message, side.model, signal);
			signal.throwIfAborted();
			side.running.started = Date.now();
			await this.#read(side, message, await engine.startAnswer(body, this.#stream(side), signal), signal, seconds);
			measureDrive(this.chat.live, message, side.running);
		} catch (reason) {
			// A window that closes: the second model must not start in its last moment.
			if (!signal.aborted) await this.chat.stillHere();
			this.#failed(message, reason, signal);
		} finally {
			side.running = null;
			side.blocked = null;
			side.step = '';
			void this.chat.save(conversation);
		}
	}

	async #read(side: Side, message: ChatMessage, stream: ReadableStream<Uint8Array>, signal: AbortSignal, seconds?: number): Promise<void> {
		const running = side.running ?? undefined;
		const timer = new ReasoningTimer(seconds, () => (!signal.aborted && message.completion_id ? engine.endThinking(message.completion_id, side.model) : Promise.resolve(false)));
		try {
			for await (const event of readChat(readSse(textChunks(stream)))) {
				if (signal.aborted) break;
				const failed = applyEvent(message, running, event);
				if (failed) throw failed;
				if (event.type !== 'delta') continue;
				if (event.reasoning) timer.start();
				if (event.content) timer.finish();
			}
		} finally {
			timer.finish();
		}
		if (!message.finish && !signal.aborted) await this.chat.stillHere();
		message.finish ??= 'aborted';
		// A model that asks for a tool gets none here, so its answer ends with what it wrote.
		if (message.finish === 'tool_calls') message.finish = 'stop';
		delete message.tool_calls;
	}

	#failed(message: ChatMessage, reason: unknown, signal: AbortSignal): void {
		if (signal.aborted) {
			message.finish = 'aborted';
			return;
		}
		message.finish = 'error';
		message.error = reason instanceof ApiError && reason.code === CONTEXT_CODE ? NO_CONTEXT : reason instanceof Error ? reason.message : String(reason);
	}

	// After a reload: an answer that the engine still writes, or has whole, is read from its start. The other one does not start by itself.
	async resume(): Promise<void> {
		const { conversation } = this;
		const open = this.sides.filter((side) => side.answer && this.message(side.answer) && !this.message(side.answer)?.finish);
		if (!conversation || this.running || open.length === 0) return;
		this.running = true;
		const release = await this.chat.lock(conversation.id);
		if (!release) {
			// Another window writes it, and the list reads it again when that window saves.
			this.running = false;
			return;
		}
		this.#controller = new AbortController();
		const { signal } = this.#controller;
		try {
			const sessions = await engine.lookupStreams(open.map((side) => this.#stream(side))).catch(() => []);
			await Promise.all(
				open.map(async (side) => {
					const message = this.message(side.answer);
					if (!message) return;
					const known = sessions.some((session) => session.conversation_id.startsWith(this.#stream(side)));
					const stream = known ? await engine.replayStream(this.#stream(side), signal).catch(() => null) : null;
					if (!stream) {
						message.finish = 'aborted';
						return;
					}
					side.running = newRunning({ message: message.id, model: side.model, resumed: true });
					side.step = 'writing';
					message.content = '';
					delete message.reasoning;
					try {
						await this.#read(side, message, stream, signal);
					} catch (reason) {
						if (!signal.aborted) await this.chat.stillHere();
						this.#failed(message, reason, signal);
					} finally {
						side.running = null;
						side.step = '';
					}
				})
			);
		} finally {
			this.running = false;
			this.#save();
			release();
		}
	}
}

export class CompareStore {
	// A comparison that has no question yet.
	#fresh = $state<Comparison | null>(null);
	refusal = $state<Refusal | null>(null);
	readonly #known = new Map<string, Comparison>();

	constructor(readonly chat: ChatStore) {}

	// The comparison on the screen, or null in every other conversation.
	get open(): Comparison | null {
		const { current } = this.chat;
		if (!current) return this.#fresh;
		const saved = readComparison(current.settings);
		if (!saved) return null;
		let known = this.#known.get(current.id);
		// Another window changed it, so it was read again.
		if (!known || (!known.running && known.conversation !== current)) {
			known = new Comparison(this.chat, saved, current, known?.together);
			this.#known.set(current.id, known);
		}
		return known;
	}

	// A new comparison in place of the open conversation, with the model that answers now and another one.
	start(): void {
		const models = this.#suggest();
		this.chat.startNew();
		this.#fresh = new Comparison(this.chat, { models, answers: ['', ''] });
	}

	#suggest(): [string, string] {
		const { live } = this.chat;
		const usable = (live.library?.models ?? []).filter((model) => !model.draft_only && !model.purpose && model.available && !model.missing);
		const loaded = usable.filter((model) => isLoaded(runtimeStatus(live.models, model.id))).map((model) => model.id);
		const order = [...new Set([this.chat.model, ...loaded, live.application?.default_model ?? '', ...usable.filter((model) => model.favorite).map((model) => model.id), ...usable.map((model) => model.id)])].filter((id) => usable.some((model) => model.id === id));
		return [order[0] ?? '', order[1] ?? ''];
	}

	forgetNew(): void {
		this.#fresh = null;
	}

	keep(comparison: Comparison, conversation: Conversation): void {
		this.#fresh = null;
		comparison.conversation = conversation;
		this.#known.set(conversation.id, comparison);
	}

	otherRuns(comparison: Comparison): boolean {
		return [...this.#known.values()].some((item) => item !== comparison && item.running);
	}

	isRunning(id: string): boolean {
		return this.#known.get(id)?.running ?? false;
	}

	stop(id: string): void {
		this.#known.get(id)?.stop();
	}

	// The user unloads a model: a comparison that uses it now stops.
	stopModel(model: string): void {
		for (const item of this.#known.values()) if (item.sides.some((side) => side.model === model && (side.running || side.step === 'loading' || side.step === 'beside'))) item.stop();
	}

	async resume(): Promise<void> {
		await this.open?.resume();
	}

	// The model that was loaded next to the other one leaves the memory.
	async end(): Promise<void> {
		const { open } = this;
		open?.stop();
		if (open) open.together = false;
		const ended = await api.endCompare().catch(() => null);
		if (ended?.unloaded) this.chat.live.markModel(ended.unloaded, 'unloaded');
	}
}
