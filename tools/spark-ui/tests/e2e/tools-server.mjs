// Test stand-in for the tools of the manager: the MCP servers (/api/mcp), the tools a model can use (/api/tools) and the
// working folder (/api/workspace). It follows the rules of tool-center.cpp for what is on and what needs an approval.
// POST /api/test/tools sets the servers, the results of the calls and the files; GET /api/test/tools tells what was called.
import { randomBytes } from 'node:crypto';

const id = () => randomBytes(8).toString('hex');
const object = (properties = {}, required = []) => ({ type: 'object', properties, required });
const define = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: object(properties, required) } });

const builtin = {
	computer: { name: 'computer_status', kind: 'read', definition: define('computer_status', 'Free memory, loaded models and drive speed.') },
	time: { name: 'current_time', kind: 'read', definition: define('current_time', 'The date and the time.') },
	conversations: { name: 'search_conversations', kind: 'read', definition: define('search_conversations', 'Searches earlier conversations.', { query: { type: 'string' } }, ['query']) }
};
const inFolder = {
	read: [
		{ name: 'read_file', kind: 'read', definition: define('read_file', 'Reads a file.', { path: { type: 'string' } }, ['path']) },
		{ name: 'grep_search', kind: 'read', definition: define('grep_search', 'Searches text in files.', { pattern: { type: 'string' } }, ['pattern']) }
	],
	write: [{ name: 'write_file', kind: 'files', definition: define('write_file', 'Writes a file.', { path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']) }],
	shell: [{ name: 'exec_shell_command', kind: 'act', definition: define('exec_shell_command', 'Runs a command.', { command: { type: 'string' } }, ['command']) }]
};

export function createTools({ ui, publish }) {
	let servers;
	let removed;
	let files;
	let results;
	let calls;
	let missing;
	let tests;

	function reset() {
		servers = [];
		removed = new Map();
		files = { 'README.md': '# Site', 'site/index.html': '<h1>Hello</h1>', 'site/styles.css': 'h1 { color: teal; }', 'docs/notes.md': 'Notes' };
		results = {};
		calls = [];
		missing = false;
		tests = null;
	}

	const settings = () => ui().values.tools ?? {};
	const state = () => ({ servers });

	function create(input) {
		const kind = input.kind ?? 'stdio';
		const server = { id: id(), name: input.name, kind, enabled: input.enabled !== false, status: 'connected', attempted: Date.now(), tools: [], resources: [], templates: [], prompts: [], ...input };
		return clean(server);
	}

	// As the manager: only the names of secrets leave it, and a server that is off has no tools to show.
	function clean(server) {
		const names = (value) => (Array.isArray(value) ? value : Object.keys(value ?? {}));
		const result = { ...server };
		if (server.kind === 'http') result.headers = names(server.headers);
		else result.environment = names(server.environment);
		if (!server.enabled) result.status = 'off';
		return result;
	}

	function permissionOf(kind, chosen) {
		const approve = settings().behavior?.approve_changes !== false;
		if (chosen === 'block') return 'block';
		return chosen !== 'always' || (approve && kind !== 'read') ? 'ask' : 'always';
	}

	function tools() {
		const chosen = settings();
		const list = [];
		// The defaults of the manager (tool-center.cpp): the search in conversations is on since wave UI-8.1.
		const defaults = { computer: true, time: true, conversations: true };
		for (const [key, tool] of Object.entries(builtin)) if (chosen.builtin?.[key] ?? defaults[key]) list.push({ ...tool, source: 'builtin', tool: tool.name, permission: 'always' });
		const folder = chosen.folder ?? {};
		if (folder.path && !missing) {
			for (const key of ['read', 'write', 'shell']) {
				if (!(folder[key] ?? key === 'read')) continue;
				for (const tool of inFolder[key]) list.push({ ...tool, source: 'folder', tool: tool.name, permission: permissionOf(tool.kind, 'always') });
			}
		}
		if (chosen.behavior?.mcp !== false) {
			for (const server of servers) {
				if (!server.enabled || server.status !== 'connected') continue;
				for (const tool of server.tools ?? []) {
					list.push({ name: tool.name, source: 'mcp', server: server.id, server_name: server.name, tool: tool.name, title: tool.title, kind: tool.kind, permission: permissionOf(tool.kind, tool.permission), row_param: tool.row_param, definition: define(tool.name, tool.description ?? '', { path: { type: 'string' } }) });
				}
			}
		}
		return { tools: list, folder: folder.path ? { path: folder.path, exists: !missing, error: '' } : null };
	}

	const refuse = (status, reason, error) => [status, { error, reason }];

	async function call(body, req) {
		const tool = tools().tools.find((item) => item.name === body?.name);
		if (!tool) return refuse(404, 'off', `The tool '${body?.name}' is not available.`);
		if (tool.permission === 'block') return refuse(403, 'blocked', 'The user blocked this tool.');
		if (tool.permission === 'ask' && body.approved !== true) return refuse(409, 'approval', 'This tool needs the approval of the user.');
		const entry = { name: body.name, arguments: body.arguments, approved: body.approved === true, conversation: body.conversation, ended: 'done' };
		calls.push(entry);
		const result = results[body.name] ?? {};
		if (result.delayMs) {
			const closed = await new Promise((done) => {
				const timer = setTimeout(() => done(false), result.delayMs);
				req.socket.once('close', () => {
					clearTimeout(timer);
					done(true);
				});
			});
			if (closed) {
				entry.ended = 'cancelled';
				return 'sent';
			}
		}
		if (result.status) return refuse(result.status, result.reason, result.text ?? 'The tool failed.');
		return [200, { text: result.text ?? `${body.name} result`, error: result.error === true, attachments: result.attachments ?? [], milliseconds: result.milliseconds ?? 200 }];
	}

	function workspace(query) {
		const folder = settings().folder?.path ?? '';
		if (!folder) return { folder: null, files: [], cut: false };
		const wanted = query.toLowerCase();
		const folders = [...new Set(Object.keys(files).filter((path) => path.includes('/')).map((path) => path.slice(0, path.lastIndexOf('/'))))];
		const all = [...Object.keys(files).map((path) => ({ path, name: path.split('/').at(-1), folder: false, size: files[path].length })), ...folders.map((path) => ({ path, name: path.split('/').at(-1), folder: true }))];
		const first = all.filter((file) => file.name.toLowerCase().startsWith(wanted));
		return { folder, files: [...first, ...all.filter((file) => !first.includes(file) && file.path.toLowerCase().includes(wanted))], cut: false };
	}

	async function handle(method, url, body, req, res) {
		const parts = url.pathname.split('/').filter(Boolean);
		const route = `${method} ${url.pathname}`;
		if (route === 'POST /api/test/tools') {
			if (body.servers) servers = body.servers.map(create);
			if (body.results) results = body.results;
			if (body.files) files = body.files;
			if (body.missing !== undefined) missing = body.missing;
			if (body.test) tests = body.test;
			publish(state());
			return [200, state()];
		}
		if (route === 'GET /api/test/tools') return [200, { calls, servers, tools: tools().tools }];
		if (route === 'GET /api/tools') return [200, tools()];
		if (route === 'POST /api/tools/call') return call(body, req);
		if (route === 'GET /api/workspace/files') return [200, workspace(url.searchParams.get('q') ?? '')];
		if (route === 'GET /api/workspace/file') {
			const text = files[url.searchParams.get('path') ?? ''];
			if (text === undefined) return refuse(404, 'missing_file', 'The file was not found.');
			res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
			res.end(text);
			return 'sent';
		}
		if (route === 'GET /api/mcp') return [200, state()];
		if (route === 'POST /api/mcp/test') return [200, tests ?? { ok: true, info: { name: 'test' }, tools: 4, resources: 2, templates: 0, prompts: 1, lines: [] }];
		if (route === 'POST /api/mcp/import') {
			if (!body?.mcpServers) return refuse(400, 'request', 'This is not a file of MCP servers.');
			const added = [];
			const skipped = [];
			for (const [name, value] of Object.entries(body.mcpServers)) {
				if (servers.some((server) => server.name === name)) {
					skipped.push({ name, reason: 'exists', detail: '' });
					continue;
				}
				const server = create(value.url ? { name, kind: 'http', url: value.url, headers: value.headers, enabled: false } : { name, kind: 'stdio', command: [value.command, ...(value.args ?? [])].join(' '), environment: value.env, enabled: false });
				servers = [...servers, server];
				added.push({ id: server.id, name });
			}
			publish(state());
			return [200, { added, skipped }];
		}
		if (route === 'POST /api/mcp/servers') {
			if (servers.some((server) => server.name === body.name)) return refuse(409, 'exists', 'A server with this name is already in the list.');
			const server = create(body);
			servers = [...servers, server];
			publish(state());
			return [200, server];
		}
		if (parts[0] === 'api' && parts[1] === 'mcp' && parts[2] === 'servers' && parts[3]) {
			const key = parts[3];
			if (parts[4] === 'restore') {
				const server = removed.get(key);
				if (!server) return refuse(404, 'missing_server', 'The server was not found.');
				removed.delete(key);
				servers = [...servers, server];
				publish(state());
				return [200, server];
			}
			const server = servers.find((item) => item.id === key);
			if (!server) return refuse(404, 'missing_server', 'The server was not found.');
			if (method === 'DELETE') {
				servers = servers.filter((item) => item !== server);
				removed.set(key, server);
				publish(state());
				return [200, { ok: true }];
			}
			if (method === 'PATCH') {
				const { permissions = {}, row_params: rowParams = {}, ...rest } = body;
				const next = clean({ ...server, ...rest, tools: (server.tools ?? []).map((tool) => ({ ...tool, permission: permissions[tool.name] ?? tool.permission, row_param: rowParams[tool.name] ?? tool.row_param })) });
				if (rest.enabled) next.status = 'connected';
				servers = servers.map((item) => (item === server ? next : item));
				publish(state());
				return [200, next];
			}
			if (parts[4] === 'refresh') {
				const next = { ...server, status: 'connected', reason: undefined, detail: undefined, attempted: Date.now() };
				servers = servers.map((item) => (item === server ? next : item));
				publish(state());
				return [200, next];
			}
			if (parts[4] === 'log') return [200, { lines: [{ at: Date.now(), level: 'info', text: 'npx: starting the server' }, { at: Date.now(), level: 'error', text: 'ECONNREFUSED 127.0.0.1:3001' }] }];
			if (parts[4] === 'resource') return [200, { contents: [{ uri: body.uri, mimeType: 'text/plain', text: `The text of ${body.uri}` }] }];
			if (parts[4] === 'prompt') return [200, { messages: [{ role: 'user', content: { type: 'text', text: `Prompt ${body.name} ${Object.values(body.arguments ?? {}).join(' ')}`.trim() } }] }];
			if (parts[4] === 'complete') return [200, { completion: { values: ['alpha', 'beta'].filter((value) => value.startsWith(body.argument?.value ?? '')) } }];
		}
		return null;
	}

	reset();
	return { reset, handle, state };
}
