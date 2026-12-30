// Test server: serves the built UI under /, as the Spark Edge manager does, and a stand-in for the manager API
// the UI uses: application settings, UI preferences, status, and the live event stream (/api/events).
// Routes under /api/test/ let a test set the state, push events, drop the stream or make the manager refuse it.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgents } from './agents-server.mjs';
import { createChat } from './chat-server.mjs';
import { createModels } from './models-server.mjs';
import { createProjects } from './projects-server.mjs';
import { createPrompts } from './prompts-server.mjs';
import { createSampling } from './sampling-server.mjs';
import { createSettings, freshApplication } from './settings-server.mjs';
import { createTools } from './tools-server.mjs';
import { createVoice } from './voice-server.mjs';

const root = resolve(process.env.SPARK_UI_TEST_DIST ?? fileURLToPath(new URL('../../dist', import.meta.url)));
const prototype = fileURLToPath(new URL('../../../../docs/ui-prototype/index.html', import.meta.url));
const port = Number(process.env.SPARK_UI_TEST_PORT ?? 4179);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
const GB = 1024 ** 3;
const SANDBOX_POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; frame-ancestors 'self'";
// The policies of the HTML preview, as in the manager (http-facade.cpp): no network, or https files after the user allows it.
const PREVIEW_OFFLINE = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const PREVIEW_ONLINE = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

// The live state a fresh manager sends: the model server is ready and no model is loaded.
function freshLive() {
	return {
		status: { running: true, server_ready: true, phase: 'ready', port: 8080, manager_port: port, revision: 1, pending: false, active_requests: 0, engine: 'cpu', last_error: '', configuration_warning: '' },
		models: {
			data: [
				{ id: 'qwen3-30b-a3b', status: { value: 'unloaded' } },
				{ id: 'gemma-3-12b', status: { value: 'unloaded' } }
			],
			stale: false
		},
		library: {
			models: [
				{ id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * GB, favorite: true, available: true, missing: false, draft_only: false, metadata: { architecture: 'qwen3moe', expert_count: 128, expert_used_count: 8, resident_bytes: 1.6 * GB, expert_bytes: 17 * GB, supports_tools: true } },
				{ id: 'gemma-3-12b', display_name: 'Gemma 3 12B', path: 'C:/Models/gemma-3-12b-it-Q4_K_M.gguf', size_bytes: 7.3 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'gemma3' } },
				{ id: 'qwen3-0.6b', display_name: 'Qwen3 0.6B', path: 'C:/Models/Qwen3-0.6B-Q8_0.gguf', size_bytes: 0.6 * GB, favorite: false, available: true, missing: false, draft_only: true, metadata: {} }
			],
			revision: 1,
			catalog_revision: 1
		},
		downloads: { jobs: [], directory: 'C:/Models' },
		metrics: { models: {}, memory: { total_bytes: 16 * GB, available_bytes: 9.6 * GB } }
	};
}

let application;
let ui;
let live;
// While true, /api/events answers 503, as a manager with too many windows open does.
let refuseEvents = false;
// While true, the model server has running requests, so a restart is refused with 409.
let busy = false;
let nextEventId = 1;
const streams = new Set();
const models = createModels({ live: () => live, publish: (topic) => publish(topic), chat: () => chat });
// The conversations of the manager and the chat routes of the engine. The live topic carries their revision.
let conversations = { revision: 1 };
const chat = createChat({
	status: (id) => models.status(id),
	load: (id) => models.load(id),
	helper: () => live.status.config?.background_model ?? '',
	publish: (topic, value) => {
		conversations = value;
		publish(topic);
	}
});

// The MCP servers and the tools a model can use, with the settings of the Tools screen from the UI preferences.
let mcp = { servers: [] };
const tools = createTools({
	ui: () => ui,
	publish: (value) => {
		mcp = value;
		publish('mcp');
	}
});

// Wave UI-6: the agent connections, the access keys, the list of requests and the logs.
const agents = createAgents({ port, live: () => live, publish: (topic) => publish(topic), config: () => models.config() });

// Wave UI-7: the application settings, the hardware, the engines, updates, the settings file and the reset.
const settings = createSettings({
	application: () => application,
	setApplication: (value) => (application = value),
	ui: () => ui,
	setUi: (value) => (ui = value),
	library: () => live.library?.models ?? [],
	busy: () => busy,
	publish: (topic) => publish(topic)
});

// Wave UI-11: the prompt library.
const prompts = createPrompts({ publish: () => publish('prompts') });
// Wave UI-13: the sampling profiles.
const sampling = createSampling({ publish: () => publish('sampling'), library: () => live.library?.models ?? [] });
const projects = createProjects({ publish: () => publish('projects'), conversations: (id) => chat.leaveProject(id) });

const voice = createVoice({ publish: () => publish('voice') });

// The requests of Windows that wait for the page, by their token.
const opened = new Map();

function reset() {
	opened.clear();
	application = freshApplication();
	ui = { revision: 1, values: {} };
	settings.reset();
	live = freshLive();
	models.reset();
	chat.reset();
	prompts.reset();
	sampling.reset();
	projects.reset();
	voice.reset();
	tools.reset();
	agents.reset();
	mcp = tools.state();
	conversations = { revision: chat.revision() };
	live.status.config = models.config();
	refuseEvents = false;
	busy = false;
	dropStreams();
}

function topics() {
	return { ...live, application, ui, conversations, prompts: prompts.state(), sampling: sampling.state(), projects: projects.state(), voice: voice.state(), mcp, ...agents.topics() };
}

function event(topic, value) {
	return `id: ${nextEventId++}\nevent: ${topic}\ndata: ${JSON.stringify(value)}\n\n`;
}

function publish(topic) {
	const text = event(topic, topics()[topic]);
	for (const res of streams) res.write(text);
}

function dropStreams() {
	for (const res of streams) res.end();
	streams.clear();
}

function send(res, status, body, type = 'application/json', headers = {}) {
	res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
	res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readRaw(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	return Buffer.concat(chunks);
}

async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
	} catch {
		return null;
	}
}

function openStream(req, res) {
	if (refuseEvents) {
		return send(res, 503, { error: { message: 'Too many Spark Edge windows are open.', type: 'unavailable_error', spark_edge_code: 'SE-BUSY-EVENTS' } }, 'application/json', { 'Retry-After': '5' });
	}
	res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
	res.write('retry: 2000\n\n');
	for (const [topic, value] of Object.entries(topics())) res.write(event(topic, value));
	streams.add(res);
	req.on('close', () => streams.delete(res));
}

// The same rules as the manager: known theme and level values, null removes a value, a stale revision is refused.
function saveUi(body) {
	if (!body || typeof body.values !== 'object' || body.values === null || Array.isArray(body.values)) return [400, { error: 'Send {"values": {...}}.' }];
	if (body.revision !== undefined && body.revision !== ui.revision) return [409, { error: 'The preferences changed in another window.' }];
	const values = { ...ui.values };
	for (const [key, value] of Object.entries(body.values)) {
		if (!/^[A-Za-z0-9._-]{1,64}$/.test(key)) return [400, { error: `Bad key ${key}.` }];
		if (key === 'theme' && value !== null && !['light', 'dark', 'system'].includes(value)) return [400, { error: 'Unknown theme.' }];
		if (key === 'level' && value !== null && !['basic', 'advanced', 'developer'].includes(value)) return [400, { error: 'Unknown level.' }];
		if (value === null) delete values[key];
		else values[key] = value;
	}
	ui = { revision: ui.revision + 1, values };
	publish('ui');
	return [200, ui];
}

reset();

createServer(async (req, res) => {
	const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
	const route = `${req.method} ${url.pathname}`;
	if (/^\/api\/(application|hardware|engines|updates|about|settings|test\/settings)(\/|$)/.test(url.pathname) && route !== 'GET /api/application') {
		const answer = await settings.handle(req.method, url, req.method === 'GET' ? {} : ((await readBody(req)) ?? {}));
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/(api\/conversations|api\/attachments|api\/legacy-ui\/|api\/test\/chat|v1\/|props$)/.test(url.pathname)) {
		const body = req.method === 'GET' || req.method === 'DELETE' ? {} : route === 'POST /api/attachments' ? await readRaw(req) : await readBody(req);
		const answer = await chat.handle(req.method, url, body, req, res);
		if (answer === 'sent') return;
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/api\/prompts(\/|$)/.test(url.pathname)) {
		const answer = prompts.handle(req.method, url, req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req));
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/api\/sampling-profiles(\/|$)/.test(url.pathname)) {
		const answer = sampling.handle(req.method, url, req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req));
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/api\/projects(\/|$)/.test(url.pathname)) {
		const answer = projects.handle(req.method, url, req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req));
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/api\/(voice|test\/voice)(\/|$)/.test(url.pathname)) {
		const answer = await voice.handle(req.method, url, req.method === 'GET' ? {} : url.pathname === '/api/voice/transcribe' ? await readRaw(req) : await readBody(req));
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/api\/(mcp|tools|workspace|test\/tools)(\/|$)/.test(url.pathname)) {
		const answer = await tools.handle(req.method, url, req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req), req, res);
		if (answer === 'sent') return;
		if (answer) return send(res, answer[0], answer[1]);
	}
	if (/^\/(api\/(connections|access|requests|activity|log-sessions|logs|diagnostics\/bundle|recommendation|stop|drain|shutdown|test\/agents)(\/|$)|sparkmoe\/v1\/(paging|config)$|metrics$)/.test(url.pathname)) {
		const answer = await agents.handle(req.method, url, req.method === 'GET' ? {} : ((await readBody(req)) ?? {}), req, res);
		if (answer === 'sent') return;
		if (answer) return send(res, answer[0], answer[1]);
		return send(res, 404, { error: 'Not found' });
	}
	if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/models/') || url.pathname.startsWith('/sparkmoe/')) {
		if (!['GET /api/events', 'GET /api/application', 'POST /api/application', 'GET /api/ui-preferences', 'POST /api/ui-preferences', 'GET /api/status', 'POST /api/restart', 'POST /api/open/take'].includes(route) && !url.pathname.startsWith('/api/test/') || ['POST /api/test/browse', 'POST /api/test/plan', 'POST /api/test/compare', 'POST /api/test/load-time', 'POST /api/test/busy-delete', 'GET /api/test/catalogs-asked'].includes(route)) {
			const body = req.method === 'GET' ? {} : await readBody(req);
			const answer = await models.handle(req.method, url, body);
			if (answer) return send(res, answer[0], answer[1]);
		}
	}
	switch (route) {
		case 'GET /api/events':
			return openStream(req, res);
		case 'GET /api/application':
			return send(res, 200, application);
		case 'GET /api/ui-preferences':
			return send(res, 200, ui);
		case 'POST /api/ui-preferences': {
			const [status, body] = saveUi(await readBody(req));
			return send(res, status, body);
		}
		case 'GET /api/status':
			return send(res, 200, live.status);
		case 'POST /api/start':
			live.status = { ...live.status, phase: 'starting', running: true, server_ready: false };
			publish('status');
			setTimeout(() => {
				live.status = { ...live.status, phase: 'ready', server_ready: true };
				publish('status');
			}, 400);
			return send(res, 200, { ok: true });
		case 'POST /api/restart':
			if (busy) {
				const body = (await readBody(req)) ?? {};
				if (!body.wait_seconds) return send(res, 409, { error: 'Requests are running now.', code: 'active-requests' });
				const refusal = await agents.drain('restart', () => (busy ? 1 : 0));
				if (refusal) return send(res, 409, { error: 'The restart did not happen.', code: refusal });
				busy = false;
			}
			// A restart applies the saved model server settings.
			live.status = { ...live.status, phase: 'starting', server_ready: false, pending: false };
			publish('status');
			setTimeout(() => {
				live.status = { ...live.status, phase: 'ready', server_ready: true };
				publish('status');
			}, 400);
			return send(res, 200, { ok: true, manager_port: port });

		// What Windows asked to open (wave UI-10): each token opens once.
		case 'POST /api/open/take': {
			const { token } = (await readBody(req)) ?? {};
			const request = opened.get(token);
			opened.delete(token);
			return request ? send(res, 200, request) : send(res, 404, { error: 'This request was already opened.' });
		}

		// Test controls.
		case 'POST /api/test/open': {
			const token = String(opened.size + 1).padStart(32, '0');
			opened.set(token, await readBody(req));
			return send(res, 200, { token });
		}
		case 'GET /api/test/state':
			return send(res, 200, { ...application, ui: ui.values, streams: streams.size, models: live.models });
		case 'POST /api/test/bump':
			application = { ...application, revision: application.revision + 1 };
			return send(res, 200, application);
		case 'POST /api/test/reset':
			reset();
			return send(res, 200, application);
		case 'POST /api/test/live': {
			// Replaces the given topics and pushes them to every open stream, as the manager does on a change.
			const patch = (await readBody(req)) ?? {};
			for (const [topic, value] of Object.entries(patch)) {
				if (topic === 'ui') ui = value;
				else if (topic === 'application') application = value;
				else live[topic] = value;
				publish(topic);
			}
			return send(res, 200, { ok: true });
		}
		case 'POST /api/test/busy': {
			busy = ((await readBody(req)) ?? {}).busy !== false;
			return send(res, 200, { busy });
		}
		case 'POST /api/test/drop':
			dropStreams();
			return send(res, 200, { ok: true });
		case 'POST /api/test/refuse': {
			const body = (await readBody(req)) ?? {};
			refuseEvents = body.refuse !== false;
			if (refuseEvents) dropStreams();
			return send(res, 200, { refuse: refuseEvents });
		}
	}
	// The approved prototype, for the style comparison tests.
	if (url.pathname === '/prototype/') return send(res, 200, await readFile(prototype), types['.html']);
	// Its font files (wave UI-8.2), by name only.
	const font = /^\/prototype\/fonts\/([a-z-]+\.woff2)$/.exec(url.pathname);
	if (font) {
		const data = await readFile(join(dirname(prototype), 'fonts', font[1])).catch(() => null);
		return data ? send(res, 200, data, types['.woff2']) : send(res, 404, 'Not found', 'text/plain');
	}
	// Its brand mark, by name only.
	const mark = /^\/assets\/branding\/svg\/([a-z0-9-]+\.svg)$/.exec(url.pathname);
	if (mark) {
		const data = await readFile(join(dirname(prototype), '../../assets/branding/svg', mark[1])).catch(() => null);
		return data ? send(res, 200, data, types['.svg']) : send(res, 404, 'Not found', 'text/plain');
	}
	const vendor = /^\/tools\/spark-ui\/src\/lib\/assets\/(agents|vendors)\/([a-z0-9-]+\.(?:svg|png|jpg))$/.exec(url.pathname);
	if (vendor) {
		const data = await readFile(join(dirname(prototype), '../../tools/spark-ui/src/lib/assets', vendor[1], vendor[2])).catch(() => null);
		return data ? send(res, 200, data, types[extname(vendor[2])] ?? 'application/octet-stream') : send(res, 404, 'Not found', 'text/plain');
	}
	// The addresses of the UI before wave UI-9 (/next/...) go to the same place under /.
	if (url.pathname === '/next' || url.pathname.startsWith('/next/')) {
		res.writeHead(308, { Location: (url.pathname.slice('/next'.length) || '/') + url.search });
		return res.end();
	}
	const relative = decodeURIComponent(url.pathname.slice(1)) || 'index.html';
	const file = normalize(join(root, relative));
	if (!file.startsWith(root + sep)) return send(res, 403, 'Forbidden', 'text/plain');
	// The page that runs the code of a model is closed by its header, as in the manager (http-facade.cpp).
	const closed = relative === 'sandbox.html' ? { 'Content-Security-Policy': SANDBOX_POLICY } : relative === 'preview.html' ? { 'Content-Security-Policy': url.searchParams.has('net') ? PREVIEW_ONLINE : PREVIEW_OFFLINE } : {};
	try {
		return send(res, 200, await readFile(file), types[extname(file)] ?? 'application/octet-stream', closed);
	} catch {
		return send(res, 200, await readFile(join(root, 'index.html')), types['.html']);
	}
})
	.listen(port, '127.0.0.1', () => console.log(`spark-ui test server on http://127.0.0.1:${port}/`))
	// Node closes a quiet connection after 5 seconds, and a request of a test that starts at that moment would fail.
	.keepAliveTimeout = 600_000;
