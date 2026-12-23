// Test stand-in for the prompt library of the manager (/api/prompts): the same checks and the same answers.
import { randomBytes } from 'node:crypto';

const KINDS = ['writing', 'code', 'translate'];
const fold = (text) => text.replace(/[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g, '').toLowerCase();

export function createPrompts({ publish }) {
	let prompts;
	let revision;
	// The library was filled once, so the examples do not come again.
	let started;

	function reset() {
		prompts = [];
		revision = 1;
		started = false;
	}

	function changed() {
		started = true;
		revision += 1;
		publish();
	}

	const list = () => ({ prompts: [...prompts].sort((a, b) => b.created_at - a.created_at), revision, examples: !started });

	function clean(input) {
		if (!input?.name?.trim?.()) return [400, 'The prompt needs a name of up to 400 bytes.'];
		if (!input.text?.trim?.()) return [400, 'The prompt needs a text of up to 256 KB.'];
		if (!/^[^\s/]+$/.test(input.shortcut ?? '')) return [400, 'The shortcut is one word without spaces or slashes.'];
		if (!KINDS.includes(input.kind)) return [400, 'The kind is writing, code or translate.'];
		return [200, { name: input.name, shortcut: input.shortcut, kind: input.kind, text: input.text }];
	}

	const taken = (shortcut, own) => prompts.find((prompt) => prompt.id !== own && fold(prompt.shortcut) === fold(shortcut));

	function handle(method, url, body) {
		const id = url.pathname.split('/')[3];
		const route = `${method} ${url.pathname}`;
		if (route === 'GET /api/prompts') return [200, list()];
		if (route === 'POST /api/prompts/examples') {
			if (!started) {
				const now = Date.now();
				prompts = body.map((prompt, index) => ({ id: randomBytes(16).toString('hex'), ...clean(prompt)[1], example: true, created_at: now - index, revision: 1 }));
				changed();
			}
			return [200, list()];
		}
		if (route === 'POST /api/prompts') {
			const [status, prompt] = clean(body);
			if (status !== 200) return [status, { error: prompt }];
			const stored = { id: body.id ?? randomBytes(16).toString('hex'), ...prompt, example: body.example === true, created_at: body.created_at || Date.now(), revision: 1 };
			if (prompts.some((item) => item.id === stored.id)) return [409, { error: 'This prompt already exists.' }];
			const other = taken(stored.shortcut, stored.id);
			if (other) return [422, { error: `The prompt "${other.name}" already has this shortcut.` }];
			prompts.push(stored);
			changed();
			return [200, stored];
		}
		if (!id) return null;
		const stored = prompts.find((prompt) => prompt.id === id);
		if (!stored) return [404, { error: 'The prompt was not found.' }];
		if (method === 'PUT') {
			const [status, prompt] = clean(body);
			if (status !== 200) return [status, { error: prompt }];
			if (body.revision !== stored.revision) return [409, { error: 'The prompt changed in another window.' }];
			const other = taken(prompt.shortcut, id);
			if (other) return [422, { error: `The prompt "${other.name}" already has this shortcut.` }];
			Object.assign(stored, prompt, { example: false, revision: stored.revision + 1 });
			changed();
			return [200, stored];
		}
		if (method === 'DELETE') {
			prompts = prompts.filter((prompt) => prompt.id !== id);
			changed();
			return [200, { ok: true }];
		}
		return null;
	}

	reset();
	return { reset, handle, state: () => ({ revision }) };
}
