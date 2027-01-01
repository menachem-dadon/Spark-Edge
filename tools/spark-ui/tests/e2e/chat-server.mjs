// Test stand-in for the conversation routes of the manager (/api/conversations, /api/attachments) and the chat
// routes of the engine (/v1/chat/completions with streaming, resume through /v1/stream and /v1/streams/lookup,
// stop with DELETE /v1/stream, and /props). POST /api/test/chat sets how the next answers behave. With holdAt, an answer
// waits before that piece until a test sets holdAt to null, so a test can read the screen at a known point. "replies" and "holds"
// are the same for one model, by its ID.
// A request for the summary of a conversation gets the text of "summary". "overflow" is how many of the next answers do not fit
// in the context, and "tokens" is what the engine counts for every request (else a quarter of its letters).
// A request to a model that is off loads it first, as the manager does for programs, unless X-Spark-Autoload: never refuses that.
import { randomBytes } from 'node:crypto';

const DAY = 24 * 60 * 60 * 1000;

function id() {
	return randomBytes(16).toString('hex');
}

const roles = new Set(['system', 'user', 'assistant', 'tool']);

export function createChat({ publish, status, load, helper }) {
	let conversations;
	let trash;
	// The copies of the old UI database that the import sent before it started (wave UI-9).
	let backups;
	let files;
	let revision;
	let script;
	// Streams by conversation id: the bytes sent so far, whether they ended, and who is reading.
	let sessions;
	let requests;

	function reset() {
		conversations = new Map();
		trash = new Map();
		backups = [];
		files = new Map();
		revision = 1;
		sessions = new Map();
		requests = [];
		script = { reply: 'שלום! זו תשובה לדוגמה.', reasoning: '', delayMs: 15, chunk: 4, error: null, status: 200, firstDelayMs: 0, nCtx: 32768, turns: [], title: '', holdAt: null, replies: {}, holds: {}, summary: '## Goal\nThe summary of the test.', summaryFinish: 'stop', overflow: 0, tokens: null, audio: false,
			// What the chat template of every model can do with thinking.
			caps: { supports_thinking: true, supports_thinking_toggle: true } };
	}

	function changed() {
		revision += 1;
		publish('conversations', { revision });
	}

	function summary(conversation) {
		const result = {
			id: conversation.id,
			name: conversation.name,
			created_at: conversation.created_at,
			updated_at: conversation.updated_at,
			pinned: conversation.pinned,
			model: conversation.model,
			messages: conversation.messages.length,
			revision: conversation.revision
		};
		if (conversation.forked_from) result.forked_from = conversation.forked_from;
		if (conversation.project) result.project = conversation.project;
		if (conversation.settings?.compare) result.compare = true;
		if (conversation.deleted_at) result.deleted_at = conversation.deleted_at;
		return result;
	}

	// The same checks as the manager store: known roles, ids that can be file names, and links inside the conversation.
	function clean(input) {
		if (!input || typeof input !== 'object' || Array.isArray(input)) return [400, 'Send the conversation as a JSON object.'];
		const messages = Array.isArray(input.messages) ? input.messages : [];
		const ids = new Set();
		for (const message of messages) {
			if (!/^[A-Za-z0-9_-]{1,64}$/.test(message?.id ?? '') || ids.has(message.id)) return [400, 'Each message needs its own id.'];
			if (!roles.has(message.role)) return [400, 'Unknown message role.'];
			if (typeof message.content !== 'string') return [400, 'Each message needs content text.'];
			ids.add(message.id);
		}
		for (const message of messages) {
			if (message.parent && !ids.has(message.parent)) return [400, 'A message points at a parent that is not in the conversation.'];
			for (const child of message.children ?? []) if (!ids.has(child)) return [400, 'A message points at a child that is not in the conversation.'];
		}
		if (input.current !== null && input.current !== undefined && !ids.has(input.current)) return [400, 'current must be a message of the conversation or null.'];
		return [
			200,
			{
				name: typeof input.name === 'string' ? input.name : '',
				pinned: input.pinned === true,
				model: typeof input.model === 'string' ? input.model : '',
				settings: input.settings && typeof input.settings === 'object' ? input.settings : {},
				current: input.current ?? null,
				messages,
				...(typeof input.forked_from === 'string' ? { forked_from: input.forked_from } : {}),
				...(input.project ? { project: input.project } : {})
			}
		];
	}

	// Each message before its answers, and one version before the next one.
	function inOrder(messages) {
		const byId = new Map(messages.map((message) => [message.id, message]));
		const result = [];
		const visit = (message) => {
			result.push(message);
			for (const child of message.children ?? []) if (byId.has(child)) visit(byId.get(child));
		};
		for (const message of messages) if (!message.parent) visit(message);
		return result;
	}

	function list(query, inTrash) {
		const source = [...(inTrash ? trash : conversations).values()];
		// Without the points of Hebrew, and in any letter case. A message counts once, with its text or the name of a file.
		const fold = (text) => text.replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '').toLowerCase();
		const needle = fold(query);
		const items = [];
		for (const conversation of source) {
			const item = summary(conversation);
			if (!needle) {
				items.push(item);
				continue;
			}
			if (fold(conversation.name).includes(needle)) item.match = 'name';
			for (const message of inOrder(conversation.messages)) {
				if (message.role === 'system') continue;
				const texts = [{ text: message.content, match: 'message' }, ...(message.extra ?? []).map((file) => ({ text: file.name, match: 'file' }))];
				const hit = texts.find(({ text }) => fold(text).includes(needle));
				if (!hit) continue;
				item.matches = (item.matches ?? 0) + 1;
				if (item.matches > 1) continue;
				item.match ??= hit.match;
				item.message = message.id;
				const at = Math.max(0, fold(hit.text).indexOf(needle) - 40);
				item.snippet = hit.text.slice(at, at + needle.length + 120);
			}
			if (item.match) items.push(item);
		}
		const key = inTrash ? 'deleted_at' : 'updated_at';
		items.sort((a, b) => b[key] - a[key]);
		return { conversations: items, revision };
	}

	function sse(value) {
		return `data: ${JSON.stringify(value)}\n\n`;
	}

	// Writes one answer as the engine streams it: the thinking, then the text in small pieces, then the timings.
	function stream(res, body, conversationId) {
		requests.push({ body, conversation: conversationId });
		const session = conversationId ? { bytes: '', done: false, readers: new Set(), started_at: Date.now(), cancelled: false, model: body.model } : null;
		if (session) sessions.set(conversationId, session);
		const write = (text) => {
			if (session) {
				session.bytes += text;
				for (const reader of session.readers) reader.write(text);
			}
			if (!res.writableEnded && !res.destroyed) res.write(text);
		};
		const finish = () => {
			if (session) {
				session.done = true;
				for (const reader of session.readers) reader.end();
				session.readers.clear();
			}
			if (!res.writableEnded) res.end();
		};
		res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
		const completion = 'chatcmpl-' + id();
		const model = body.model || 'qwen3-30b-a3b';
		// The next answer of a script with several turns: its own text, thinking and tool calls ([{name, arguments}]).
		const asked = body.messages?.at(-1)?.content;
		const summary = body.max_tokens > 0 && (typeof asked === 'string' ? asked : JSON.stringify(asked ?? '')).includes('Return ONLY the summary');
		const turn = summary ? { reply: script.summary, reasoning: '' } : (script.turns[0] ?? {});
		if (!summary) script.turns = script.turns.slice(1);
		const pieces = [];
		const reasoning = body.chat_template_kwargs?.enable_thinking === false ? '' : (turn.reasoning ?? script.reasoning);
		for (let at = 0; at < reasoning.length; at += script.chunk) pieces.push({ reasoning_content: reasoning.slice(at, at + script.chunk) });
		const reply = body.continue_final_message ? ' והמשך.' : (turn.reply ?? (turn.calls ? '' : (script.replies[model] ?? script.reply)));
		for (let at = 0; at < reply.length; at += script.chunk) pieces.push({ content: reply.slice(at, at + script.chunk) });
		for (const [at, call] of (turn.calls ?? []).entries()) {
			const text = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {});
			const half = Math.ceil(text.length / 2);
			pieces.push({ tool_calls: [{ index: at, id: `call_${id().slice(0, 8)}`, type: 'function', function: { name: call.name, arguments: text.slice(0, half) } }] });
			pieces.push({ tool_calls: [{ index: at, function: { arguments: text.slice(half) } }] });
		}
		const prompt = JSON.stringify(body.messages ?? []).length;
		write(sse({ id: completion, model, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant' } }], prompt_progress: { total: prompt, cache: 0, processed: prompt, time_ms: 120 } }));
		let index = 0;
		let stopped = false;
		const stop = () => {
			stopped = true;
		};
		res.on('close', () => {
			// A closed window does not stop the engine: the answer goes on into the session, as llama-server does.
			if (!session) stop();
		});
		if (session) session.stop = stop;
		const step = () => {
			if (stopped || session?.cancelled) return finish();
			if (script.error && index === Math.floor(pieces.length / 2)) {
				write(`event: error\ndata: ${JSON.stringify({ error: { message: script.error, spark_edge_code: 'SE-ENGINE-ERROR' } })}\n\n`);
				return finish();
			}
			if (index === (script.holds[model] ?? script.holdAt)) return setTimeout(step, 20);
			if (index < pieces.length) {
				write(sse({ id: completion, model, object: 'chat.completion.chunk', choices: [{ index: 0, delta: pieces[index] }] }));
				index += 1;
				return setTimeout(step, script.delayMs);
			}
			const predicted = Math.ceil(reply.length / 4);
			write(sse({ id: completion, model, choices: [{ index: 0, delta: {}, finish_reason: turn.calls ? 'tool_calls' : summary ? script.summaryFinish : (turn.finish ?? 'stop') }], timings: { cache_n: 12, prompt_n: Math.ceil(prompt / 4), prompt_ms: 120, prompt_per_second: 120, predicted_n: predicted, predicted_ms: predicted * 80, predicted_per_second: 12.5 } }));
			write('data: [DONE]\n\n');
			finish();
		};
		setTimeout(step, script.firstDelayMs);
	}

	const writing = (model) => [...sessions.values()].filter((session) => session.model === model && !session.done);

	async function handle(method, url, body, req, res) {
		const parts = url.pathname.split('/').filter(Boolean);
		const route = `${method} ${url.pathname}`;
		if (route === 'POST /api/test/chat') {
			const { forget, many, ...rest } = body ?? {};
			// A library of years: this many short conversations at once.
			for (let at = 0; at < (many ?? 0); at++) {
				const key = id();
				const time = Date.now() - at * 3600_000;
				conversations.set(key, { id: key, name: `Conversation ${at}`, model: 'qwen3-30b-a3b', settings: {}, pinned: false, messages: [], current: '', created_at: time, updated_at: time, revision: 1 });
			}
			if (many) changed();
			// As if the engine restarted: the answers it was writing are gone.
			if (forget) {
				for (const session of sessions.values()) session.cancelled = true;
				sessions.clear();
			}
			script = { ...script, ...rest };
			return [200, script];
		}
		if (route === 'GET /api/test/chat') return [200, { requests, conversations: [...conversations.values()], trash: [...trash.values()], files: files.size, backups }];
		if (route === 'POST /api/legacy-ui/backup') {
			if (!Array.isArray(body)) return [400, { error: 'Send the conversations of the old UI as a JSON list.' }];
			const name = `legacy-ui-conversations-20261216-120000-${url.searchParams.get('part') ?? '1'}.json`;
			backups.push({ name, items: body });
			return [200, { path: `C:\\SparkEdge\\backups\\${name}`, folder: 'C:\\SparkEdge\\backups', name, conversations: body.length, bytes: JSON.stringify(body).length }];
		}
		if (route === 'GET /api/conversations') return [200, list(url.searchParams.get('q') ?? '', url.searchParams.get('trash') === '1')];
		// Settings > Privacy and data: every conversation, its files and the recycle bin go away at once.
		if (route === 'POST /api/conversations/delete-all') {
			if (body?.confirm !== 'delete-all') return [400, { error: 'Send confirm: delete-all to delete every conversation.' }];
			conversations.clear();
			trash.clear();
			files.clear();
			changed();
			return [200, { ok: true }];
		}
		if (route === 'POST /api/conversations/empty-trash') {
			const deleted = trash.size;
			trash.clear();
			if (deleted) changed();
			return [200, { deleted }];
		}
		// As if the conversation was deleted some days ago.
		if (route === 'POST /api/test/chat/age') {
			trash.get(body.id).deleted_at -= body.days * DAY;
			changed();
			return [200, { ok: true }];
		}
		if (route === 'POST /api/conversations') {
			const [status, conversation] = clean(body);
			if (status !== 200) return [status, { error: conversation }];
			const key = typeof body.id === 'string' ? body.id : id();
			if (conversations.has(key) || trash.has(key)) return [409, { error: 'A conversation with this id already exists.' }];
			const now = Date.now();
			const stored = { id: key, ...conversation, created_at: body.created_at || now, updated_at: body.updated_at || now, revision: 1 };
			conversations.set(key, stored);
			changed();
			return [200, stored];
		}
		if (parts[0] === 'api' && parts[1] === 'conversations' && parts[2]) {
			const key = parts[2];
			if (parts[3] === 'restore' && method === 'POST') {
				const stored = trash.get(key);
				if (!stored) return [404, { error: 'The conversation is not in the recycle bin.' }];
				trash.delete(key);
				delete stored.deleted_at;
				stored.revision += 1;
				conversations.set(key, stored);
				changed();
				return [200, summary(stored)];
			}
			if (method === 'DELETE') {
				const live = conversations.get(key);
				if (live) {
					conversations.delete(key);
					trash.set(key, { ...live, deleted_at: Date.now() });
					changed();
					if (url.searchParams.get('permanent') !== '1') return [200, { ok: true }];
				}
				if (!trash.has(key)) return [404, { error: 'The conversation was not found.' }];
				trash.delete(key);
				changed();
				return [200, { ok: true }];
			}
			const stored = conversations.get(key);
			if (!stored) return [404, { error: 'The conversation was not found.' }];
			if (method === 'GET') return [200, stored];
			if (method === 'PUT') {
				if (body?.revision !== stored.revision) return [409, { error: 'The conversation changed in another window. Reload it before saving.' }];
				const [status, conversation] = clean(body);
				if (status !== 200) return [status, { error: conversation }];
				// The time moves only with the messages, as in the manager: showing another version of an answer is not activity.
				const same = JSON.stringify(stored.messages) === JSON.stringify(conversation.messages);
				const next = { ...stored, project: undefined, ...conversation, id: key, updated_at: same ? stored.updated_at : Date.now(), revision: stored.revision + 1 };
				conversations.set(key, next);
				changed();
				return [200, next];
			}
			if (method === 'PATCH') {
				if (body?.revision !== stored.revision) return [409, { error: 'The conversation changed in another window. Reload it before saving.' }];
				if ('name' in body) stored.name = String(body.name);
				if ('pinned' in body) stored.pinned = body.pinned === true;
				if ('project' in body) stored.project = body.project || undefined;
				stored.revision += 1;
				changed();
				return [200, summary(stored)];
			}
		}
		if (route === 'POST /api/attachments') {
			const bytes = body;
			if (!Buffer.isBuffer(bytes) || bytes.length === 0) return [400, { error: 'The file is empty.' }];
			const key = id();
			const name = decodeURIComponent(req.headers['x-file-name'] ?? 'file');
			const meta = { id: key, name, mime: req.headers['content-type'] ?? 'application/octet-stream', size: bytes.length, created_at: Date.now() };
			files.set(key, { meta, bytes });
			return [200, meta];
		}
		if (method === 'GET' && parts[0] === 'api' && parts[1] === 'attachments' && parts[2]) {
			const file = files.get(parts[2]);
			if (!file) return [404, { error: 'The file was not found.' }];
			res.writeHead(200, { 'Content-Type': file.meta.mime, 'Cache-Control': 'no-store' });
			res.end(file.bytes);
			return 'sent';
		}
		if (route === 'POST /v1/chat/completions') {
			if (script.status !== 200) return [script.status, { error: { message: script.error ?? 'The model is not available.', spark_edge_code: 'SE-MODEL-UNAVAILABLE' } }];
			const conversation = (req.headers['x-conversation-id'] ?? '').toString();
			const model = body.model;
			// A title goes to the helper model when there is one, and that model may load for it.
			const toHelper = req.headers['x-spark-priority'] === 'background' && helper() !== '';
			if (!toHelper && !['loaded', 'sleeping', 'loading'].includes(status(model))) {
				if (req.headers['x-spark-autoload'] === 'never') return [409, { error: { message: `The model ${model} is not loaded.`, type: 'invalid_request_error', code: 'model_not_loaded', spark_edge_code: 'SE-REQ-MODEL-NOT-LOADED', model } }];
				if (!load(model)) return [400, { error: { message: 'Unknown model.', type: 'invalid_request_error' } }];
			}
			while (status(model) === 'loading' && !res.destroyed) await new Promise((done) => setTimeout(done, 20));
			// Reading ahead, and the title from the helper model.
			if (body.stream === false) {
				requests.push({ body, conversation, background: req.headers['x-spark-priority'] === 'background' });
				return [200, { choices: [{ index: 0, message: { role: 'assistant', content: script.title }, finish_reason: 'stop' }] }];
			}
			if (script.overflow > 0 && conversation) {
				script.overflow -= 1;
				requests.push({ body, conversation, refused: true });
				return [400, { error: { message: 'the request exceeds the available context size', type: 'exceed_context_size_error', spark_edge_code: 'SE-CTX-EXCEEDED' } }];
			}
			stream(res, body, conversation);
			return 'sent';
		}
		if (route === 'POST /v1/chat/completions/input_tokens') {
			if (!['loaded', 'sleeping'].includes(status(body.model))) return [409, { error: { message: 'The model is not loaded.' } }];
			return [200, { input_tokens: script.tokens ?? Math.ceil(JSON.stringify(body.messages ?? []).length / 4) }];
		}
		if (route === 'POST /v1/chat/completions/control') return [200, { success: true }];
		if (route === 'POST /v1/streams/lookup') {
			const ids = Array.isArray(body?.conversation_ids) ? body.conversation_ids : [];
			const found = [];
			for (const [key, session] of sessions) {
				if (ids.some((wanted) => key === wanted || key.startsWith(wanted + '::'))) {
					found.push({ conversation_id: key, is_done: session.done, total_bytes: session.bytes.length, started_at: session.started_at, completed_at: session.done ? Date.now() : 0 });
				}
			}
			return [200, found];
		}
		if (url.pathname === '/v1/stream') {
			const key = url.searchParams.get('conv_id') ?? '';
			const session = sessions.get(key);
			if (!session) return [404, { error: { message: 'Stream not found or expired' } }];
			if (method === 'DELETE') {
				session.cancelled = true;
				session.stop?.();
				return [200, { success: true }];
			}
			const from = Number(url.searchParams.get('from') ?? 0);
			res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
			res.write(session.bytes.slice(from));
			if (session.done) res.end();
			else {
				session.readers.add(res);
				res.on('close', () => session.readers.delete(res));
			}
			return 'sent';
		}
		// The values a model file recommends, as the engine reports them (Qwen3 asks for these).
		if (route === 'GET /props') return [200, { default_generation_settings: { n_ctx: script.nCtx, params: { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, repeat_penalty: 1, presence_penalty: 1.5, frequency_penalty: 0, seed: -1 } }, modalities: { vision: true, audio: script.audio }, chat_template_caps: script.caps }];
		return null;
	}

	reset();
	return {
		reset,
		handle,
		caps: () => script.caps,
		busy: (model) => writing(model).length > 0,
		stop: (model) => writing(model).forEach((session) => (session.cancelled = true)),
		revision: () => revision,
		// The conversations of a project that was deleted stay, outside of any project.
		leaveProject: (project) => {
			const left = [...conversations.values(), ...trash.values()].filter((item) => item.project === project);
			for (const item of left) delete item.project;
			if (left.length) changed();
			return left.length;
		},
 expire: () => trash.forEach((item, key) => item.deleted_at < Date.now() - 30 * DAY && trash.delete(key))
	};
}
