// The tools of Spark Edge for the whole window: the MCP servers with their live state, the choices of the Tools screen, and
// the list of tools the manager runs now.
import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import type { LiveState } from '$lib/state/live.svelte';
import { allTools, builtinFlags, needsManagedTools } from './catalog';
import { patchToolSettings, readToolSettings, type ToolPatch, type ToolSettings } from './settings';
import type { McpImportResult, McpServer, McpServerInput, Permission, ToolEntry, ToolList } from './types';

const CONNECT_WAIT_MS = 6000;

export class ToolsStore {
	list = $state<ToolList | null>(null);
	error = $state<string | null>(null);
	#saving: Promise<void> = Promise.resolve();
	#reading: Promise<ToolList> | null = null;
	#next: Promise<ToolList> | null = null;

	constructor(readonly live: LiveState) {}

	get settings(): ToolSettings {
		return readToolSettings(this.live.ui?.values.tools);
	}

	get servers(): McpServer[] {
		return this.live.mcp ?? [];
	}

	// Every tool that is on, with the ones that run in this window.
	get all(): ToolEntry[] {
		return allTools(this.list?.tools ?? [], this.settings);
	}

	// Reads the servers, and connects the ones that are on.
	async connect(): Promise<void> {
		this.live.apply('mcp', await api.getMcp());
	}

	// Reads the tools again. A call that comes while one is on its way waits for it and reads once more, as something may have
	// changed since it started.
	refresh(): Promise<ToolList> {
		if (this.#reading) {
			this.#next ??= this.#reading
				.catch(() => undefined)
				.then(() => {
					this.#next = null;
					return this.refresh();
				});
			return this.#next;
		}
		this.#reading = this.#read().finally(() => (this.#reading = null));
		return this.#reading;
	}

	async #read(): Promise<ToolList> {
		try {
			this.list = await api.getTools();
			this.error = null;
			return this.list;
		} catch (reason) {
			this.error = reason instanceof Error ? reason.message : String(reason);
			throw reason;
		}
	}

	// The tools for an answer that starts now. A server that just started to connect gets a moment, so the first answer after
	// the program opens has its tools.
	async ready(settings: ToolSettings, signal?: AbortSignal): Promise<ToolEntry[]> {
		if (!needsManagedTools(settings, this.live.mcp)) return [];
		let list = await this.refresh();
		const busy = () => settings.behavior.mcp && this.settings.behavior.mcp && this.servers.some((server) => server.enabled && server.status === 'connecting' && Date.now() - (server.attempted ?? 0) < CONNECT_WAIT_MS);
		if (busy()) {
			while (busy() && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, 150));
			list = await this.refresh();
		}
		return list.tools;
	}

	// Saves one change after the other, so two quick clicks do not undo each other.
	save(patch: ToolPatch | ((settings: ToolSettings) => ToolPatch)): Promise<void> {
		return this.#enqueue(async () => {
			let prefs = this.live.ui ?? await api.getUiPreferences();
			for (let attempt = 0; ; attempt++) {
				const settings = prefs.values.tools;
				const next = patchToolSettings(settings, typeof patch === 'function' ? patch(readToolSettings(settings)) : patch);
				try {
					this.live.apply('ui', await api.setUiPreferences({ tools: next }, prefs.revision));
					break;
				} catch (reason) {
					if (!(reason instanceof ApiError) || reason.status !== 409 || attempt === 4) throw reason;
					prefs = await api.getUiPreferences();
					this.live.apply('ui', prefs);
				}
			}
			void this.#changed();
		});
	}

	#enqueue<T>(work: () => Promise<T>): Promise<T> {
		const next = this.#saving.then(work);
		this.#saving = next.then(() => undefined, () => undefined);
		return next;
	}

	// The tools follow a change, once somebody asked for them. A failure shows at the next use.
	async #changed(): Promise<void> {
		if (this.list) await this.refresh().catch(() => undefined);
	}

	#put(server: McpServer): void {
		const known = this.servers.some((item) => item.id === server.id);
		this.live.apply('mcp', { servers: known ? this.servers.map((item) => (item.id === server.id ? server : item)) : [...this.servers, server] });
	}

	async add(input: McpServerInput): Promise<McpServer> {
		if (input.enabled && !this.settings.behavior.mcp) {
			await this.#stopServers();
			await this.save({ behavior: { mcp: true } });
		}
		const server = await api.addMcpServer(input);
		this.#put(server);
		return server;
	}

	async update(id: string, patch: McpServerInput): Promise<McpServer> {
		return this.#enqueue(async () => {
			for (let attempt = 0; ; attempt++) {
				const revision = this.servers.find((server) => server.id === id)?.revision;
				try {
					const server = await api.updateMcpServer(id, { ...patch, revision });
					this.#put(server);
					if (patch.enabled && this.settings.behavior.mcp) await this.connect().catch(() => undefined);
					void this.#changed();
					return server;
				} catch (reason) {
					if (!(reason instanceof ApiError) || reason.status !== 409 || reason.reason !== 'conflict' || attempt === 4) throw reason;
					await this.connect();
				}
			}
		});
	}

	async remove(id: string): Promise<void> {
		await api.removeMcpServer(id);
		this.live.apply('mcp', { servers: this.servers.filter((item) => item.id !== id) });
	}

	async restore(id: string): Promise<void> {
		this.#put(await api.restoreMcpServer(id));
	}

	async reconnect(id: string): Promise<McpServer> {
		const server = await api.refreshMcpServer(id);
		this.#put(server);
		return server;
	}

	async import(file: unknown): Promise<McpImportResult> {
		const result = await api.importMcpServers(file);
		await this.connect();
		return result;
	}

	setPermission(server: string, tool: string, permission: Permission): Promise<McpServer> {
		return this.update(server, { permissions: { [tool]: permission } });
	}

	async #stopServers(except?: string): Promise<void> {
		if (this.live.mcp === null) await this.connect();
		for (const server of this.servers) if (server.enabled && server.id !== except) await this.update(server.id, { enabled: false });
	}

	// A server that turns on turns the general MCP switch on. The servers that this switch kept quiet stay off.
	async #setServer(id: string, on: boolean): Promise<void> {
		if (!on || this.settings.behavior.mcp) {
			await this.update(id, { enabled: on });
			return;
		}
		await this.#stopServers(id);
		await this.save({ behavior: { mcp: true } });
		await this.update(id, { enabled: true });
	}

	// The switches in the composer and in the settings edit the same choices.
	async setSource(source: string, on: boolean): Promise<void> {
		if (source.startsWith('mcp:')) return this.#setServer(source.slice(4), on);
		if (source === 'mcp') {
			// The general switch turns every server off with it.
			await this.save({ behavior: { mcp: on } });
			await (on ? this.connect().catch(() => undefined) : this.#stopServers());
			return;
		}
		if (source.startsWith('folder:')) return this.save({ folder: { [source.slice('folder:'.length)]: on } });
		const name = source.slice('builtin:'.length);
		if (name in builtinFlags) return this.save({ builtin: { [builtinFlags[name as keyof typeof builtinFlags]]: on } });
		if (name === 'run_javascript') return this.save({ builtin: { javascript: on ? 'ask' : 'block' } });
		return this.save((settings) => {
			const off = settings.custom_off.filter((item) => item !== name);
			return { custom_off: on ? off : [...off, name] };
		});
	}

	// The user allowed this tool for good, from a card in the chat.
	async allowAlways(entry: ToolEntry): Promise<void> {
		if (entry.source === 'mcp' && entry.server) await this.setPermission(entry.server, entry.tool, 'always');
		else if (entry.name === 'run_javascript') await this.save({ builtin: { javascript: 'always' } });
	}
}

const KEY = Symbol('tools');

export function setTools(store: ToolsStore): ToolsStore {
	setContext(KEY, store);
	return store;
}

export function useTools(): ToolsStore {
	const store = getContext<ToolsStore | undefined>(KEY);
	if (!store) throw new Error('useTools needs the root layout above it.');
	return store;
}
