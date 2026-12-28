import { getContext, setContext } from 'svelte';
import type { McpServer, McpState } from '$lib/features/tools/types';
import type { AccessState, ActivityLive, ApplicationSettings, DownloadsState, LibraryState, LiveMetrics, ManagerStatus, RequestsLive, RuntimeModel, UiPreferences, VoiceState } from '$lib/api/types';

// connecting: the first connection. open: events arrive. reconnecting: the stream broke and comes back by itself.
// unavailable: the manager did not answer for a while, so the UI says so.
export type Connection = 'connecting' | 'open' | 'reconnecting' | 'unavailable';

// The part of EventSource that the store uses, so tests can pass a fake.
export interface EventStreamLike {
	readonly readyState: number;
	onopen: ((event: Event) => void) | null;
	onerror: ((event: Event) => void) | null;
	addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
	close(): void;
}

export type EventStreamFactory = (url: string) => EventStreamLike;

const CLOSED = 2;
export const EVENTS_URL = '/api/events';
// After this long without a connection, the UI shows that Spark Edge is not available.
export const UNAVAILABLE_AFTER_MS = 4000;
const RETRY_STEPS_MS = [1000, 2000, 4000, 8000];

export interface Timers {
	setTimeout(callback: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

const browserTimers: Timers = {
	setTimeout: (callback, ms) => setTimeout(callback, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

// The live state of Spark Edge, from the manager event stream (GET /api/events).
// The manager sends every topic when the stream opens, then only the topics that change.
export class LiveState {
	connection = $state<Connection>('connecting');
	status = $state<ManagerStatus | null>(null);
	models = $state<RuntimeModel[]>([]);
	// False until the engine told once which models run, so "no model is loaded" is never a guess.
	modelsKnown = $state(false);
	library = $state<LibraryState | null>(null);
	downloads = $state<DownloadsState | null>(null);
	metrics = $state<LiveMetrics | null>(null);
	application = $state<ApplicationSettings | null>(null);
	ui = $state<UiPreferences | null>(null);
	// Grows when any window changes a conversation, so the list knows to read it again.
	conversations = $state(0);
	// Grows when any window changes the prompt library.
	prompts = $state(0);
	// Grows when any window changes a project or its files.
	projects = $state(0);
	// The sampling profiles.
	sampling = $state(0);
	// The MCP servers with their state and their tools. null until the manager sent them.
	mcp = $state<McpServer[] | null>(null);
	// Who uses the models now, the last five minutes of the engine, and the size of the running log.
	requests = $state<RequestsLive | null>(null);
	activity = $state.raw<ActivityLive | null>(null);
	log = $state<{ session: string; size: number; events?: number } | null>(null);
	access = $state<AccessState | null>(null);
	// The speech models, and whether this build has speech recognition.
	voice = $state<VoiceState | null>(null);
	// True once every topic arrived at least once.
	readonly ready = $derived(this.status !== null && this.library !== null && this.metrics !== null);

	readonly #factory: EventStreamFactory;
	readonly #timers: Timers;
	#stream: EventStreamLike | null = null;
	#retry: unknown = null;
	#unavailable: unknown = null;
	#failures = 0;
	#stopped = true;

	constructor(factory: EventStreamFactory = (url) => new EventSource(url), timers: Timers = browserTimers) {
		this.#factory = factory;
		this.#timers = timers;
	}

	// Opens the stream, once. Returns a function that closes it.
	start(): () => void {
		if (this.#stopped) {
			this.#stopped = false;
			this.#open();
			this.#watchAvailability();
		}
		return () => this.stop();
	}

	stop(): void {
		this.#stopped = true;
		this.#stream?.close();
		this.#stream = null;
		if (this.#retry !== null) this.#timers.clearTimeout(this.#retry);
		if (this.#unavailable !== null) this.#timers.clearTimeout(this.#unavailable);
		this.#retry = this.#unavailable = null;
	}

	// Connects again now, for the "try again" button.
	reconnect(): void {
		if (this.#stopped) return;
		this.#stream?.close();
		if (this.#retry !== null) this.#timers.clearTimeout(this.#retry);
		this.#retry = null;
		this.#failures = 0;
		this.#open();
	}

	// Applies one event, or the answer of the manager to a save, which carries the same shape. The two travel on separate
	// connections, so an answer can arrive after the event of a newer change: an older revision does not replace a newer one.
	// The stream itself always applies, since a manager that started again may count from the start.
	apply(topic: string, value: unknown, fromStream = false): void {
		if (!value || typeof value !== 'object') return;
		if (!fromStream && (topic === 'ui' || topic === 'library' || topic === 'application')) {
			const known = this[topic]?.revision ?? 0;
			if ((value as { revision?: number }).revision! < known) return;
		}
		switch (topic) {
			case 'status':
				this.status = value as ManagerStatus;
				break;
			case 'models':
				this.models = ((value as { data?: RuntimeModel[] }).data ?? []).filter((model) => typeof model?.id === 'string');
				this.modelsKnown = true;
				break;
			case 'library':
				this.library = value as LibraryState;
				break;
			case 'downloads':
				this.downloads = value as DownloadsState;
				break;
			case 'metrics':
				this.metrics = value as LiveMetrics;
				break;
			case 'application':
				this.application = value as ApplicationSettings;
				break;
			case 'ui':
				this.ui = value as UiPreferences;
				break;
			case 'conversations': {
				const revision = (value as { revision?: unknown }).revision;
				if (typeof revision === 'number') this.conversations = revision;
				break;
			}
			case 'prompts': {
				const revision = (value as { revision?: unknown }).revision;
				if (typeof revision === 'number') this.prompts = revision;
				break;
			}
			case 'sampling': {
				const revision = (value as { revision?: unknown }).revision;
				if (typeof revision === 'number') this.sampling = revision;
				break;
			}
			case 'projects': {
				const revision = (value as { revision?: unknown }).revision;
				if (typeof revision === 'number') this.projects = revision;
				break;
			}
			case 'mcp': {
				const servers = (value as Partial<McpState>).servers;
				if (Array.isArray(servers)) {
					const previous = new Map(this.mcp?.map((server) => [server.id, server]));
					this.mcp = servers.map((server) => {
						const newer = previous.get(server.id);
						return newer && (newer.revision ?? 0) > (server.revision ?? 0) ? newer : server;
					});
				}
				break;
			}
			case 'requests':
				this.requests = value as RequestsLive;
				break;
			case 'activity':
				this.activity = value as ActivityLive;
				break;
			case 'log':
				this.log = value as { session: string; size: number; events?: number };
				break;
			case 'access':
				this.access = value as AccessState;
				break;
			case 'voice':
				this.voice = value as VoiceState;
				break;
		}
	}

	// What the manager just answered about a model, a moment before the event that says the same.
	markModel(id: string, value: 'loading' | 'unloaded'): void {
		this.models = this.models.map((model) => (model.id !== id || (value === 'loading' && ['loaded', 'sleeping'].includes(model.status.value)) ? model : { ...model, status: { value } }));
	}

	#open(): void {
		const stream = this.#factory(EVENTS_URL);
		this.#stream = stream;
		stream.onopen = () => {
			if (this.#stream !== stream) return;
			this.#failures = 0;
			this.connection = 'open';
			if (this.#unavailable !== null) this.#timers.clearTimeout(this.#unavailable);
			this.#unavailable = null;
		};
		stream.onerror = () => {
			if (this.#stream !== stream || this.#stopped) return;
			if (this.connection === 'open') {
				this.connection = 'reconnecting';
				this.#watchAvailability();
			}
			// The browser retries a broken stream by itself. A refused one (an HTTP error) stays closed, so retry here.
			if (stream.readyState === CLOSED) {
				stream.close();
				const delay = RETRY_STEPS_MS[Math.min(this.#failures, RETRY_STEPS_MS.length - 1)] ?? 8000;
				this.#failures++;
				this.#retry = this.#timers.setTimeout(() => {
					this.#retry = null;
					if (!this.#stopped) this.#open();
				}, delay);
			}
		};
		for (const topic of ['status', 'models', 'library', 'downloads', 'metrics', 'application', 'ui', 'conversations', 'prompts', 'projects', 'sampling', 'mcp', 'requests', 'activity', 'log', 'access', 'voice']) {
			stream.addEventListener(topic, (event) => {
				if (this.#stream !== stream) return;
				try {
					this.apply(topic, JSON.parse(event.data), true);
				} catch {
					// A broken event is skipped. The next change of the topic sends it whole again.
				}
			});
		}
	}

	#watchAvailability(): void {
		if (this.#unavailable !== null) return;
		this.#unavailable = this.#timers.setTimeout(() => {
			this.#unavailable = null;
			if (!this.#stopped && this.connection !== 'open') this.connection = 'unavailable';
		}, UNAVAILABLE_AFTER_MS);
	}
}

const KEY = Symbol('live');

export function provideLive(live: LiveState): LiveState {
	setContext(KEY, live);
	return live;
}

export function useLive(): LiveState {
	const live = getContext<LiveState | undefined>(KEY);
	if (!live) throw new Error('useLive needs the root layout above it.');
	return live;
}
