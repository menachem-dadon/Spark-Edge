// Settings of MCP servers as other programs write them ("mcpServers"), read in the window so one pasted server fills the form.
import type { McpServerInput } from './types';

function record(value: unknown): Record<string, unknown> | null {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

function values(source: unknown): Record<string, string> {
	return Object.fromEntries(Object.entries(record(source) ?? {}).map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value)]));
}

// One line for a command and its arguments, as the manager reads it (split_command in child-process.cpp).
export function joinCommand(parts: readonly string[]): string {
	return parts.map((part) => (part === '' || /\s/.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part.replaceAll('"', '\\"'))).join(' ');
}

// The servers in a text: a whole file, its inner part, or one server without a name. null when it is something else.
export function readServers(content: string): McpServerInput[] | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(content);
	} catch {
		return null;
	}
	const file = record(parsed);
	if (!file) return null;
	let list = record(file.mcpServers) ?? record(file.servers);
	if (!list) {
		const single = 'command' in file || 'url' in file;
		list = single ? { '': file } : file;
	}
	const result: McpServerInput[] = [];
	for (const [name, value] of Object.entries(list)) {
		const server = record(value);
		if (!server) return null;
		const url = text(server.url) || text(server.serverUrl) || text(server.httpUrl);
		if (url) {
			result.push({ name, kind: 'http', url, headers: values(server.headers) });
		} else if (text(server.command)) {
			const rest = Array.isArray(server.args) ? server.args.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))) : [];
			// Without arguments, the command may already be a whole line.
			const command = rest.length || !/\s/.test(text(server.command)) ? joinCommand([text(server.command), ...rest]) : text(server.command);
			result.push({ name, kind: 'stdio', command, directory: text(server.cwd), environment: values(server.env) });
		} else {
			return null;
		}
	}
	return result.length ? result : null;
}
