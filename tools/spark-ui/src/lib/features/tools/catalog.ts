// The tools a conversation offers to the model: the ones the manager runs (built in, working folder, MCP servers), the ones
// that run in this window (the closed code box and the attached files), and the custom ones that are only shown to the model.
// The texts here are for the model, so they are in English and short: the model reads them before the first answer.
import type { IconName } from '$lib/design-system/icons';
import { parseCustomTools, type ToolSettings } from './settings';
import type { McpServer, ToolDefinition, ToolEntry, ToolKind } from './types';

export interface ToolContext {
	// false when the template of the model has no tools, null when the manager does not know.
	supported: boolean | null;
	// The sources this conversation turned off (sourcesOff in settings.ts).
	off: readonly string[];
	// The conversation has attached files.
	files: boolean;
	vision: boolean;
	audio: boolean;
}

function definition(name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDefinition {
	return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } };
}

function javascriptTool(math: boolean): ToolDefinition {
	return definition(
		'run_javascript',
		'Run JavaScript code in a closed sandbox, for calculations and checks. No network, files or page. The code is the body of an async function: ' +
			`print with console.log or return a value. Stops after 10 seconds.${math ? ' The global nerdamer does symbolic math.' : ''}`,
		{ code: { type: 'string', description: 'The code to run' } },
		['code']
	);
}

const mathTool = definition(
	'symbolic_math',
	'Exact math without rounding: solve, simplify, factor, expand, differentiate, integrate. Returns the exact answer and its decimal value. Send an expression or a system of linear equations.',
	{
		expression: { type: 'string', description: 'For example: solve(x^2-5*x+6, x) or diff(sin(x)^2, x) or integrate(x*e^x, x) or factor(x^2-1) or 1/3+1/7' },
		equations: { type: 'array', items: { type: 'string' }, description: 'A linear system, for example ["x+y=3", "x-y=1"]' },
		variables: { type: 'array', items: { type: 'string' }, description: 'The unknowns of the system' }
	},
	[]
);

const attachmentTool = definition(
	'read_attachment',
	'Read again a file that the user attached to this conversation: all of it, a part, or the parts around a text.',
	{
		name: { type: 'string', description: 'The file name' },
		search: { type: 'string', description: 'Return only the parts around this text' },
		offset: { type: 'integer', description: 'Start at this character' }
	},
	['name']
);

export function sourceOf(entry: Pick<ToolEntry, 'source' | 'server' | 'name'>): string {
	if (entry.source === 'mcp') return `mcp:${entry.server ?? ''}`;
	if (entry.source === 'folder') return 'folder';
	return `builtin:${entry.name}`;
}

// Every globally enabled tool, before filtering for the conversation and model.
export function allTools(managed: readonly ToolEntry[], settings: ToolSettings): ToolEntry[] {
	const own = (name: string, permission: ToolEntry['permission'], value: ToolDefinition): ToolEntry => ({ name, source: 'window', tool: name, kind: 'read', permission, definition: value });
	const result: ToolEntry[] = [];
	for (const entry of managed) {
		if (entry.source === 'folder' && settings.folder.enabled) result.push(entry);
		else if (entry.source === 'mcp' && settings.behavior.mcp) result.push(entry);
		else if (entry.source === 'builtin' && settings.builtin[builtinFlags[entry.name as keyof typeof builtinFlags]]) result.push(entry);
	}
	const { javascript, math, attachments } = settings.builtin;
	if (javascript !== 'block') result.push(own('run_javascript', javascript, javascriptTool(math)));
	if (math) result.push(own('symbolic_math', 'always', mathTool));
	if (attachments) result.push(own('read_attachment', 'always', attachmentTool));
	const taken = new Set<string>([...builtinOrder, ...result.map((entry) => entry.name)]);
	for (const item of parseCustomTools(settings.custom) ?? []) {
		const { name } = item.function;
		if (taken.has(name) || settings.custom_off.includes(name)) continue;
		taken.add(name);
		result.push({ name, source: 'custom', tool: name, kind: 'read', permission: 'always', definition: item });
	}
	return result;
}

// One switch of the tools button of the chat when it changes the choice of every conversation (8.3.8): a source of tools
// and whether it is on.
export interface ToolSource {
	source: string;
	kind: 'builtin' | 'folder' | 'mcp' | 'mcpGroup' | 'custom';
	// The tool of a built-in or custom switch, or the name of an MCP server.
	name: string;
	on: boolean;
}

// The built-in tools with Boolean switches, in the same order as the settings page.
export const builtinFlags = { computer_status: 'computer', search_conversations: 'conversations', symbolic_math: 'math', read_attachment: 'attachments' } as const;
const builtinOrder = ['computer_status', 'run_javascript', 'search_conversations', 'symbolic_math', 'read_attachment'] as const;

// The settings catalog includes sources even when they are unavailable or switched off.
export function globalSources(settings: ToolSettings, servers: readonly McpServer[]): ToolSource[] {
	const result: ToolSource[] = builtinOrder.map((name) => ({ source: `builtin:${name}`, kind: 'builtin', name, on: name === 'run_javascript' ? settings.builtin.javascript !== 'block' : settings.builtin[builtinFlags[name]] }));
	result.push({ source: 'folder', kind: 'folder', name: '', on: settings.folder.enabled });
	result.push({ source: 'mcp', kind: 'mcpGroup', name: '', on: settings.behavior.mcp });
	for (const server of servers) result.push({ source: `mcp:${server.id}`, kind: 'mcp', name: server.name, on: server.enabled });
	const taken = new Set<string>([...builtinOrder, 'read_attachment']);
	for (const item of parseCustomTools(settings.custom) ?? []) {
		const { name } = item.function;
		if (taken.has(name)) continue;
		taken.add(name);
		result.push({ source: `builtin:${name}`, kind: 'custom', name, on: !settings.custom_off.includes(name) });
	}
	return result;
}

// Whether a request needs the manager's tool list. Window tools and custom definitions are local.
export function needsManagedTools(settings: ToolSettings, servers: readonly McpServer[] | null): boolean {
	const { computer, conversations } = settings.builtin;
	const { enabled, read, write, shell } = settings.folder;
	return computer || conversations || (enabled && (read || write || shell))
		|| (settings.behavior.mcp && (servers === null || servers.some((server) => server.enabled)));
}

// The tools the model gets in one conversation.
export function toolsFor(managed: readonly ToolEntry[], settings: ToolSettings, context: ToolContext): ToolEntry[] {
	if (context.supported !== true) return [];
	return allTools(managed, settings).filter((entry) => {
		if (entry.permission === 'block' || context.off.includes(sourceOf(entry))) return false;
		if (entry.name === 'read_attachment' && entry.source === 'window') return context.files;
		if (entry.name === 'read_media' && entry.source === 'folder') return context.vision || context.audio;
		return true;
	});
}

// "Always" counts only when it would work: an action that changes something keeps asking while the general rule is on.
export function canAlwaysAllow(kind: ToolKind, approveChanges: boolean): boolean {
	return kind === 'read' || !approveChanges;
}

const icons: Record<string, IconName> = {
	computer_status: 'gauge',
	search_conversations: 'search',
	run_javascript: 'code',
	symbolic_math: 'grid',
	read_attachment: 'file',
	read_file: 'file',
	file_glob_search: 'search',
	grep_search: 'search',
	read_media: 'photo',
	write_file: 'edit',
	edit_file: 'edit',
	exec_shell_command: 'code',
	background_task: 'clock',
	// No longer offered; older chats still show their calls by name.
	current_time: 'clock'
};

// The names of the tools of Spark Edge have a text of their own in the interface (tool.* in the messages).
export function ownTool(name: string, source: ToolEntry['source'] | undefined): name is keyof typeof icons & string {
	return source !== 'mcp' && source !== 'custom' && name in icons;
}

export function iconOf(name: string, source: ToolEntry['source'] | undefined): IconName {
	return (ownTool(name, source) ? icons[name] : undefined) ?? 'tool';
}

// The value that the closed row of a call shows, such as the path of a file. The tool can name its parameter; otherwise the
// general setting does, and a tool of Spark Edge without that parameter shows the one that tells the most.
const telling: Record<string, string> = { search_conversations: 'query', symbolic_math: 'expression', read_attachment: 'name', file_glob_search: 'include', grep_search: 'pattern', exec_shell_command: 'command' };

export function rowValue(name: string, argumentsText: string, rowParam: string | undefined, general: string): string {
	let values: Record<string, unknown>;
	try {
		const parsed: unknown = JSON.parse(argumentsText || '{}');
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
		values = parsed as Record<string, unknown>;
	} catch {
		return '';
	}
	for (const key of [rowParam, general, telling[name]]) {
		const value = key ? values[key] : undefined;
		if (typeof value === 'string' && value.trim()) return value.trim().split(/\r?\n/)[0] ?? '';
		if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	}
	return '';
}
