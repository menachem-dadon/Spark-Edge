// Test stand-in for wave UI-6: the agent connections (/api/connections), the access keys and the network (/api/access), the list of
// requests (/api/requests), the logs (/api/log-sessions, /api/logs), the raw counters and the diagnostics bundle.
// POST /api/test/agents sets the agents, the requests, the logs and the answers; GET /api/test/agents tells what was called.
const agent = (id, name, options = {}) => ({
	id,
	name,
	installed: false,
	executable: '',
	version: '',
	support: 'supported',
	launch_supported: false,
	version_two: false,
	project: true,
	protocol: 'chat',
	host: null,
	install_url: `https://example.com/${id}`,
	description: '',
	...options
});

// The same seven agents as the manager, in the same order (connections.cpp).
const everyAgent = () => [
	agent('claude-code', 'Claude Code', { installed: true, version: '2.1.3 (Claude Code)', support: 'experimental', launch_supported: true, protocol: 'messages' }),
	agent('codex', 'Codex CLI', { installed: true, version: 'codex-cli 0.98.0', launch_supported: true, protocol: 'responses' }),
	agent('smartiai', 'SmartiAI', { installed: true, version: '1.4.0', project: false }),
	agent('continue', 'Continue', { installed: true, support: 'export', project: false, host: 'VS Code' }),
	agent('opencode', 'OpenCode'),
	agent('openclaw', 'OpenClaw', { support: 'experimental', project: false, protocol: 'responses' }),
	agent('codex-desktop', 'Codex Desktop', { support: 'manual', project: false, protocol: 'responses' })
];

const fileName = { 'claude-code': 'environment.json', codex: 'provider.toml', smartiai: 'smarti_settings.json', continue: 'config.yaml', opencode: 'opencode.json', openclaw: 'openclaw.json' };
// The running log is always from today and the older one from yesterday, whenever the tests run.
const dayBefore = (days) => {
	const date = new Date();
	date.setDate(date.getDate() - days);
	return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')];
};
const sessionName = (days, time) => `session-${dayBefore(days).join('')}-${time}.log`;
const logText = (day) => [
	`[${day} 21:45:34] Spark Edge 0.6.0 session started`,
	`[${day} 21:45:34] Spark Edge: Notification area icon ready`,
	'0.00.005.213 I srv  llama_server: initializing ...',
	'0.02.100.860 W srv  server_setup: the context is shorter than the model supports',
	'0.05.000.000 E srv  load_model: failed to open the draft model',
	''
].join('\n');

export function createAgents({ port, live, publish, config }) {
	let connectors;
	let connections;
	let removed;
	let access;
	let requests;
	let active;
	let connected;
	let today;
	let revision;
	let logs;
	let running;
	let tests;
	let failures;
	let calls;
	let next;
	let activity;
	let counters;
	let events;
	let eventsRevision;
	let draining;

	// A stop that waits for the running requests, as in the manager: it ends when nothing runs, after "now", or with a cancel.
	async function drain(action, count) {
		if (draining) return 'already-stopping';
		const mine = (draining = { end: '' });
		const deadline = Date.now() + 30_000;
		const show = (change) => {
			live().status = { ...live().status, ...change };
			publish('status');
		};
		show({ phase: 'draining', active_requests: count(), draining: { action, deadline_ms: deadline } });
		while (draining === mine && !mine.end && count() > 0 && Date.now() < deadline) await new Promise((done) => setTimeout(done, 20));
		// a reset of the tests
		if (draining !== mine) return 'cancelled';
		draining = null;
		show({ phase: 'ready', active_requests: mine.end === 'cancel' ? count() : 0, draining: null });
		return mine.end === 'cancel' ? 'cancelled' : '';
	}

	function reset() {
		connectors = everyAgent();
		connections = [];
		removed = new Map();
		access = { keys: [], network: { enabled: false, listening: false, urls: [] } };
		requests = [];
		active = [];
		connected = [];
		today = 0;
		revision = 1;
		running = sessionName(0, '214534');
		logs = { [running]: logText(dayBefore(0).join('-')), [sessionName(1, '091200')]: `[${dayBefore(1).join('-')} 09:12:00] Spark Edge 0.6.0 session started\n` };
		tests = { ok: true, ms: 2100, tool_called: true };
		failures = {};
		calls = [];
		next = 1;
		activity = { step_ms: 5000, points: 60, end_ms: Date.now(), models: {} };
		counters = {};
		draining = null;
		eventsRevision = 1;
		const event = (minutes, lvl, cmp, evt, msg, fields = {}) => ({ ts: new Date(Date.now() - minutes * 60_000).toISOString(), lvl, cmp, evt, msg, ...fields });
		events = [
			event(1, 'error', 'engine', 'engine.crashed', 'The model server crashed (exit code 5, crash 1 of 3). It starts again in 1 s', { exit_code: 5, crashes: 1 }),
			event(2, 'warn', 'gateway', 'request.failed', 'chat from Codex CLI', { rid: 'req_00000000000000a6', model: 'qwen4-35b', status: 400, error: 'SE-CTX-EXCEEDED' }),
			event(4, 'info', 'gateway', 'request.completed', 'chat from Spark Edge', { rid: 'req_00000000000000a8', model: 'qwen4-35b', status: 200, ms_total: 57000 }),
			event(5, 'info', 'settings', 'settings.changed', 'Changed settings: log_level', { settings: ['log_level'] }),
			event(9, 'info', 'manager', 'message', 'Notification area icon ready')
		];
	}

	const topics = () => ({
		requests: { revision, today, active, connected },
		activity,
		log: { session: running, size: Buffer.byteLength(logs[running] ?? ''), events: eventsRevision },
		access
	});

	const fail = (code, error) => [code === 'no-launch' || code === 'program-running' ? 409 : 400, { error, code }];

	function saved(input) {
		const id = input.id ?? `${input.connector}-${next++}`;
		const record = { id, connector: input.connector, model_id: input.model_id, project_dir: input.project_dir ?? '', launch_arguments: input.launch_arguments ?? '', include_favorites: input.include_favorites ?? false, experimental: input.experimental ?? false, last_launch_ms: null, outdated: false };
		connections = [...connections.filter((item) => item.id !== id), record];
		return record;
	}

	function preview(input) {
		const item = connectors.find((entry) => entry.id === input.connector);
		const files = [{ name: fileName[input.connector] ?? 'settings.json', content: `{\n  "model": "${input.model_id}",\n  "url": "http://127.0.0.1:${port}"\n}` }, { name: 'models.json', content: '{"models": []}' }];
		if (item?.launch_supported) files.push({ name: 'launch.cmd', content: `@echo off\r\n${input.connector} ${input.launch_arguments ?? ''}` });
		const notes = [...(failures.notes ?? [])];
		if (!item?.installed) notes.push('not-installed');
		if (input.connector === 'continue') notes.push('continue-import');
		return { files, arguments: [], notes, launch_supported: item?.launch_supported ?? false, settings_file: ['smartiai', 'openclaw'].includes(input.connector) ? `C:\\Users\\test\\${input.connector}.json` : '' };
	}

	// Returns [status, body], 'sent' when it wrote the answer itself, or null when the route is not one of these.
	async function handle(method, url, body, req, res) {
		const route = `${method} ${url.pathname}`;
		if (!url.pathname.startsWith('/api/test/') && method === 'POST') calls.push({ route: url.pathname, body });
		const refused = failures[url.pathname];
		if (refused) return refused.code ? fail(refused.code, refused.error ?? refused.code) : [refused.status ?? 500, { error: refused.error ?? 'It did not work.' }];
		switch (route) {
			case 'GET /api/connections':
				return [200, { connectors, connections, warnings: [], api_base_url: `http://127.0.0.1:${port}/v1` }];
			case 'POST /api/connections/preview':
				return [200, preview(body)];
			case 'POST /api/connections/configure':
				return [200, { connection: saved(body) }];
			case 'POST /api/connections/launch': {
				const found = connections.find((item) => item.id === body.id);
				if (!found) return [404, { error: 'Unknown connection' }];
				found.last_launch_ms = Date.now();
				return [200, { launched: true }];
			}
			case 'POST /api/connections/remove': {
				const found = connections.find((item) => item.id === body.id);
				if (!found) return [404, { error: 'Unknown connection' }];
				connections = connections.filter((item) => item !== found);
				removed.set(found.id, found);
				return [200, { removed: true }];
			}
			case 'POST /api/connections/test': {
				if (tests.delayMs) {
					let gone = false;
					req.on('close', () => (gone = true));
					res.on('close', () => (gone = true));
					const until = Date.now() + tests.delayMs;
					while (!gone && Date.now() < until) await new Promise((done) => setTimeout(done, 20));
					if (gone) {
						calls.push({ route: 'test-cancelled' });
						return 'sent';
					}
				}
				const { delayMs: _delay, ...result } = tests;
				return [200, result];
			}

			case 'GET /api/access':
				return [200, access];
			case 'POST /api/access/keys': {
				const key = { id: `key${next++}`, name: body.name, hint: 'sk-spark-...a41f', created_ms: Date.now(), last_used_ms: null };
				access = { ...access, keys: [...access.keys, key] };
				publish('access');
				return [200, { key: 'sk-spark-0123456789abcdef0123456789a41f', id: key.id, access }];
			}
			case 'POST /api/access/keys/remove': {
				const keys = access.keys.filter((key) => key.id !== body.id);
				// Without a key, the network closes, as in the manager.
				access = { keys, network: keys.length > 0 ? access.network : { enabled: false, listening: false, urls: [] } };
				publish('access');
				return [200, { access }];
			}
			case 'POST /api/access/network': {
				if (body.enabled && access.keys.length === 0) return [400, { error: 'Create an access key first.' }];
				access = { ...access, network: body.enabled ? { enabled: true, listening: true, urls: [`http://192.168.1.20:${port}/v1`] } : { enabled: false, listening: false, urls: [] } };
				publish('access');
				return [200, { access }];
			}

			case 'GET /api/requests':
				return [200, { revision, requests: [...active, ...requests].slice(0, Number(url.searchParams.get('limit') ?? 200)) }];
			case 'POST /api/activity/reset':
				activity = { ...activity, models: {} };
				publish('activity');
				return [200, { ok: true, models: live().models.data.filter((model) => model.status.value === 'loaded').map((model) => model.id) }];
			case 'GET /api/log-sessions':
				return [200, { sessions: Object.entries(logs).map(([name, text]) => ({ name, size: Buffer.byteLength(text), current: name === running })), directory: 'C:/Data/logs' }];
			case 'GET /api/logs': {
				const session = url.searchParams.get('session') || running;
				if (logs[session] === undefined) return [400, { error: 'cannot read the log session' }];
				const bytes = Buffer.from(logs[session]);
				const limit = 131072;
				const offset = url.searchParams.has('offset') ? Math.min(Number(url.searchParams.get('offset')), bytes.length) : Math.max(0, bytes.length - limit);
				const part = bytes.subarray(offset, offset + limit);
				return [200, { session, content: part.toString('utf8'), offset, next_offset: offset + part.length, total_size: bytes.length, truncated: offset > 0 }];
			}
			case 'GET /api/logs/download': {
				const session = url.searchParams.get('session') || running;
				res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${session}"` });
				res.end(logs[session] ?? '');
				return 'sent';
			}
			case 'GET /api/diagnostics/bundle':
				res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="spark-edge-diagnostics-20261214-220000.zip"' });
				res.end(Buffer.from('PK\x05\x06' + '\0'.repeat(18), 'latin1'));
				return 'sent';
			case 'GET /sparkmoe/v1/paging':
				return [200, counters];
			case 'GET /sparkmoe/v1/config':
				return [200, { mode: 'explicit', context_size: 32768 }];
			case 'GET /api/recommendation':
				return [200, { cpu: 'Test CPU', total_memory_bytes: 16 * 1024 ** 3 }];
			case 'GET /metrics':
				res.writeHead(200, { 'Content-Type': 'text/plain' });
				res.end('# TYPE llamacpp:tokens_predicted_total counter\nllamacpp:tokens_predicted_total 310\nllamacpp:tokens_predicted_seconds_total 100\n');
				return 'sent';
			case 'POST /api/stop': {
				if (active.length > 0 && !body.wait_seconds) return [409, { error: 'Requests are running now.', code: 'active-requests' }];
				const refusal = active.length > 0 ? await drain('stop', () => active.length) : '';
				if (refusal) return [409, { error: 'The stop did not happen.', code: refusal }];
				const state = live();
				state.status = { ...state.status, phase: 'stopped', running: false, server_ready: false };
				state.models = { ...state.models, data: state.models.data.map((model) => ({ ...model, status: { value: 'unloaded' } })) };
				publish('status');
				publish('models');
				return [200, { ok: true }];
			}
			case 'POST /api/drain':
				if (!draining) return [409, { error: 'Nothing waits now.' }];
				draining.end = body.now ? 'now' : 'cancel';
				return [200, { ok: true }];
			case 'GET /api/logs/events': {
				const wanted = (name) => url.searchParams.get(name) ?? '';
				const order = ['error', 'warn', 'info', 'debug', 'trace'];
				const limit = Number(wanted('limit') || 200);
				const found = events.filter(
					(event) =>
						order.indexOf(event.lvl) <= order.indexOf(wanted('level') || 'trace') &&
						(!wanted('component') || event.cmp === wanted('component')) &&
						(!wanted('model') || event.model === wanted('model')) &&
						(!wanted('rid') || event.rid === wanted('rid')) &&
						JSON.stringify(event).toLowerCase().includes(wanted('text').toLowerCase())
				);
				return [200, { revision: eventsRevision, events: found.slice(0, limit), complete: found.length <= limit }];
			}
			case 'POST /api/shutdown':
				return [200, { ok: true }];

			// Test controls.
			case 'GET /api/test/agents':
				return [200, { calls, connections, access, config: config() }];
			case 'POST /api/test/agents': {
				if (body.connectors) connectors = connectors.map((item) => ({ ...item, ...body.connectors[item.id] }));
				if (body.connections) for (const item of body.connections) Object.assign(saved(item), item);
				if (body.test) tests = body.test;
				// {"/api/route": {code | status, error}} refuses a route; "notes" adds notes to the preview.
				if (body.fail) failures = body.fail;
				if (body.counters) counters = body.counters;
				if (body.log) logs[running] += body.log;
				if (body.event) {
					events = [{ ts: new Date().toISOString(), lvl: 'info', cmp: 'manager', evt: 'message', ...body.event }, ...events];
					eventsRevision++;
				}
				for (const name of ['requests', 'active', 'connected', 'today', 'access', 'activity']) {
					if (body[name] === undefined) continue;
					if (name === 'requests') requests = body.requests;
					if (name === 'active') active = body.active;
					if (name === 'connected') connected = body.connected;
					if (name === 'today') today = body.today;
					if (name === 'access') access = { ...access, ...body.access };
					if (name === 'activity') activity = { ...activity, ...body.activity };
				}
				if (body.requests || body.active) revision++;
				for (const topic of ['requests', 'activity', 'log', 'access']) publish(topic);
				return [200, { ok: true }];
			}
		}
		return null;
	}

	reset();
	return { reset, handle, topics, drain };
}
