// Test stand-in for the sampling profiles of the manager (/api/sampling-profiles): the same checks and the same answers.
import { randomBytes } from 'node:crypto';

const fold = (text) => text.trim().toLowerCase();

export function createSampling({ publish, library }) {
	let profiles;
	let models;
	let revision;

	function reset() {
		profiles = [];
		models = {};
		revision = 1;
	}

	function changed(answer) {
		revision += 1;
		publish();
		return [200, answer];
	}

	const list = () => ({ profiles: [...profiles].sort((a, b) => a.name.localeCompare(b.name)), models, revision });
	const taken = (name, own) => profiles.some((profile) => profile.id !== own && fold(profile.name) === fold(name));
	const TAKEN = [422, { error: 'Another profile already has this name.' }];

	function handle(method, url, body) {
		const id = url.pathname.split('/')[3];
		if (!id && method === 'GET') return [200, list()];
		if (!id && method === 'POST') {
			if (!body?.name?.trim?.()) return [400, { error: 'The profile needs a name.' }];
			if (profiles.some((profile) => profile.id === body.id)) return [409, { error: 'This profile already exists.' }];
			if (taken(body.name, '')) return TAKEN;
			const stored = { id: body.id ?? randomBytes(16).toString('hex'), name: body.name.trim(), values: body.values ?? {}, created_at: body.created_at || Date.now(), revision: 1 };
			profiles.push(stored);
			return changed(stored);
		}
		if (id === 'model' && method === 'PUT') {
			const key = body.model ?? body.key;
			if (body.model && !library().some((model) => model.id === body.model)) return [404, { error: 'The model is not in the library.' }];
			const known = models[key];
			if ((known?.revision ?? 0) !== (body.revision ?? 0)) return [409, { error: 'The profile changed in another window.' }];
			const { [key]: _, ...others } = models;
			if (!body.profile) {
				models = others;
				return changed({ profile: null });
			}
			const own = body.profile.own === true;
			const record = { own, name: own ? body.profile.name : null, values: body.profile.values ?? {}, revision: (known?.revision ?? 0) + 1 };
			models = { ...others, [key]: record };
			return changed({ profile: record });
		}
		const stored = profiles.find((profile) => profile.id === id);
		if (!stored) return [404, { error: 'The profile was not found.' }];
		if (method === 'PUT') {
			if (body.revision !== stored.revision) return [409, { error: 'The profile changed in another window.' }];
			if (taken(body.name, id)) return TAKEN;
			Object.assign(stored, { name: body.name.trim(), values: body.values, revision: stored.revision + 1 });
			return changed({ ...stored });
		}
		if (method === 'DELETE') {
			profiles = profiles.filter((profile) => profile.id !== id);
			return changed({ ok: true });
		}
		return null;
	}

	reset();
	return { reset, handle, state: () => ({ revision }) };
}
