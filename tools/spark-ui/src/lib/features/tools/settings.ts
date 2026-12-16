// The choices of the Tools screen, kept by the manager in the UI preferences under "tools". The manager reads the same
// values for the tools it runs (tools/sparkmoe/tool-center.cpp), so the names and the defaults here must match it.
import type { Permission, ToolDefinition } from './types';

export interface ToolSettings {
	builtin: {
		computer: boolean;
		conversations: boolean;
		time: boolean;
		javascript: Permission;
		attachments: boolean;
		math: boolean;
	};
	folder: {
		path: string;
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
}

export const toolDefaults: ToolSettings = {
	builtin: { computer: true, conversations: true, time: true, javascript: 'always', attachments: true, math: true },
	folder: { path: '', read: true, write: false, shell: false, depth: 4, full_path: false },
	behavior: { mcp: true, approve_changes: true, max_rounds: 0, timeout: 60, show_content: false, round_stats: false, row_param: 'path' },
	custom: ''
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

// Reads the stored values. Missing and wrong ones get the defaults.
export function readToolSettings(stored: unknown): ToolSettings {
	const saved = record(stored);
	const result: Record<string, unknown> = { custom: typeof saved.custom === 'string' ? saved.custom : toolDefaults.custom };
	for (const section of sections) {
		const values = record(saved[section]);
		result[section] = Object.fromEntries(Object.entries(toolDefaults[section]).map(([key, fallback]) => [key, clean(key, values[key], fallback)]));
	}
	return result as unknown as ToolSettings;
}

// The stored values after a change. Only what differs from the defaults is kept, so a new default reaches everyone who
// did not choose, and null removes the whole key.
export function patchToolSettings(stored: unknown, patch: ToolPatch): Record<string, unknown> | null {
	const current = readToolSettings(stored);
	const result: Record<string, unknown> = {};
	for (const section of sections) {
		const merged: Record<string, unknown> = { ...current[section], ...patch[section] };
		const fallback = toolDefaults[section] as Record<string, unknown>;
		const changed = Object.entries(merged).filter(([key, value]) => clean(key, value, fallback[key]) !== fallback[key]);
		if (changed.length) result[section] = Object.fromEntries(changed.map(([key, value]) => [key, clean(key, value, fallback[key])]));
	}
	const custom = patch.custom ?? current.custom;
	if (custom.trim()) result.custom = custom;
	return Object.keys(result).length ? result : null;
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

export function sourcesOff(settings: Record<string, unknown>): string[] {
	const value = settings[OFF_KEY];
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
