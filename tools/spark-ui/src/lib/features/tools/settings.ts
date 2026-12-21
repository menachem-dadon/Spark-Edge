// The choices of the Tools screen, kept by the manager in the UI preferences under "tools". The manager reads the same
// values for the tools it runs (tools/sparkmoe/tool-center.cpp), so the names and the defaults here must match it.
import type { Permission, ToolDefinition } from './types';

export interface ToolSettings {
	builtin: {
		computer: boolean;
		conversations: boolean;
		time: boolean;
		javascript: Permission;
		math: boolean;
		attachments: boolean;
	};
	folder: {
		path: string;
		enabled: boolean;
		read: boolean;
		write: boolean;
		shell: boolean;
		// How many levels of folders the "@" search reads.
		depth: number;
		full_path: boolean;
	};
	behavior: {
		mcp: boolean;
		approve_changes: boolean;
		max_rounds: number;
		// Seconds to wait for an MCP server.
		timeout: number;
		show_content: boolean;
		round_stats: boolean;
		row_param: string;
	};
	// Tools in JSON that the model sees and Spark Edge does not run.
	custom: string;
	// The names of custom tools that are off in every conversation.
	custom_off: string[];
}

export const toolDefaults: ToolSettings = {
	builtin: { computer: false, conversations: false, time: false, javascript: 'block', math: false, attachments: false },
	folder: { path: '', enabled: false, read: false, write: false, shell: false, depth: 4, full_path: false },
	behavior: { mcp: false, approve_changes: true, max_rounds: 0, timeout: 60, show_content: false, round_stats: false, row_param: 'path' },
	custom: '',
	custom_off: []
};

// The lowest and the highest value of each number, the same as on the manager.
// 0 rounds and 0 seconds mean no limit; the stop button still ends the answer.
export const toolLimits = { depth: [1, 20], max_rounds: [0, 100], timeout: [0, 3600] } as const;

type Section = 'builtin' | 'folder' | 'behavior';
export interface ToolPatch {
	builtin?: Partial<ToolSettings['builtin']>;
	folder?: Partial<ToolSettings['folder']>;
	behavior?: Partial<ToolSettings['behavior']>;
	custom?: string;
	custom_off?: string[];
}

const sections: readonly Section[] = ['builtin', 'folder', 'behavior'];

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function clean(key: string, value: unknown, fallback: unknown): unknown {
	if (key === 'javascript') return value === 'ask' || value === 'always' || value === 'block' ? value : fallback;
	if (typeof value !== typeof fallback) return fallback;
	if (typeof value !== 'number') return value;
	const limit = toolLimits[key as keyof typeof toolLimits];
	return Number.isFinite(value) ? Math.min(limit[1], Math.max(limit[0], Math.round(value))) : fallback;
}

const names = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : []);

// Reads the choices initialized by the manager. Missing and invalid values use the new-profile defaults.
export function readToolSettings(stored: unknown): ToolSettings {
	const saved = record(stored);
	const result: Record<string, unknown> = { custom: typeof saved.custom === 'string' ? saved.custom : toolDefaults.custom, custom_off: names(saved.custom_off) };
	for (const section of sections) {
		const raw = record(saved[section]);
		const values = section === 'folder' && raw.enabled === false ? { ...raw, ...record(raw.permissions) } : raw;
		result[section] = Object.fromEntries(Object.entries(toolDefaults[section]).map(([key, fallback]) => [key, clean(key, values[key], fallback)]));
	}
	return result as unknown as ToolSettings;
}

// Keep the capabilities explicit so a previous version can read its supported choices after a downgrade.
export function patchToolSettings(stored: unknown, patch: ToolPatch): Record<string, unknown> {
	const current = readToolSettings(stored);
	const result: Record<string, unknown> = { version: 1 };
	for (const section of sections) {
		const merged: Record<string, unknown> = { ...current[section], ...patch[section] };
		const fallback = toolDefaults[section] as Record<string, unknown>;
		result[section] = Object.fromEntries(Object.entries(fallback).map(([key, value]) => [key, clean(key, merged[key], value)]));
	}
	const folder = result.folder as Record<string, unknown>;
	// Older versions read the effective permissions and ignore the saved choices while the folder is off.
	if (!folder.enabled) {
		folder.permissions = { read: folder.read, write: folder.write, shell: folder.shell };
		folder.read = folder.write = folder.shell = false;
	}
	const custom = patch.custom ?? current.custom;
	if (custom.trim()) result.custom = custom;
	const off = names(patch.custom_off ?? current.custom_off);
	if (off.length) result.custom_off = off;
	return result;
}

// The custom tools, or null when the text is not a JSON list of functions. Empty text is an empty list.
export function parseCustomTools(text: string): ToolDefinition[] | null {
	if (!text.trim()) return [];
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		return null;
	}
	if (!Array.isArray(value)) return null;
	const result: ToolDefinition[] = [];
	for (const item of value) {
		const definition = record(record(item).function);
		if (record(item).type !== 'function' || typeof definition.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(definition.name)) return null;
		if (definition.parameters !== undefined && (typeof definition.parameters !== 'object' || definition.parameters === null || Array.isArray(definition.parameters))) return null;
		result.push(item as ToolDefinition);
	}
	return result;
}

// The tools one conversation turned off for itself, as names of sources: "mcp:<server id>", "folder" or "builtin:<name>".
export const OFF_KEY = 'toolsOff';
// The conversation has its own choice of tools ("only in this conversation"). Without it the conversation follows the
// choice of the Tools screen, which the tools button of the chat changes too (8.3.8).
export const OWN_KEY = 'toolsOwn';
export const FOLLOW_GLOBAL_KEY = 'toolsFollowGlobal';

export function sourcesOff(settings: Record<string, unknown>): string[] {
	const value = settings[OFF_KEY];
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

// A conversation from before 8.3.8 that turned tools off for itself keeps that as its own choice.
export function ownTools(settings: Record<string, unknown>): boolean {
	const own = settings[OWN_KEY];
	return own === true || (own === undefined && sourcesOff(settings).length > 0);
}

// The sources that are off in this conversation, on top of the choice of the Tools screen.
export function conversationOff(settings: Record<string, unknown>): string[] {
	return settings[FOLLOW_GLOBAL_KEY] !== true && ownTools(settings) ? sourcesOff(settings) : [];
}
