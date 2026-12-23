// Test stand-in for the projects of the manager (/api/projects): the same checks and the same answers. Only the answer for one
// project has the text of its files.
import { randomBytes } from 'node:crypto';

export function createProjects({ publish, conversations }) {
	let projects;
	let revision;

	function reset() {
		projects = [];
		revision = 1;
	}

	function changed() {
		revision += 1;
		publish();
	}

	const key = () => randomBytes(16).toString('hex');
	const shown = (project) => ({ ...project, files: project.files.map(({ id, name, size, text }) => ({ id, name, size, chars: text.length })) });

	function addFile(project, file) {
		const known = project.files.findIndex((item) => item.name === file.name);
		const stored = { id: key(), name: file.name, size: file.size ?? 0, text: file.text ?? '' };
		if (known < 0) project.files.push(stored);
		else project.files[known] = stored;
	}

	function handle(method, url, body) {
		const [, , , id, part, file] = url.pathname.split('/');
		const route = `${method} ${url.pathname}`;
		if (route === 'GET /api/projects') return [200, { projects: projects.map(shown), revision }];
		if (route === 'POST /api/projects') {
			if (!body?.name?.trim?.()) return [400, { error: 'The project needs a name.' }];
			const now = Date.now();
			const project = { id: body.id ?? key(), name: body.name, instructions: body.instructions ?? '', model: body.model ?? '', files: [], created_at: body.created_at || now, updated_at: body.updated_at || now, revision: 1 };
			if (projects.some((item) => item.id === project.id)) return [409, { error: 'This project already exists.' }];
			for (const item of body.files ?? []) addFile(project, item);
			projects.push(project);
			changed();
			return [200, shown(project)];
		}
		if (!id) return null;
		const project = projects.find((item) => item.id === id);
		if (!project) return [404, { error: 'The project was not found.' }];
		if (method === 'GET') return [200, project];
		if (method === 'PATCH') {
			if (body.revision !== project.revision) return [409, { error: 'The project changed in another window.' }];
			for (const field of ['name', 'instructions', 'model']) if (field in body) project[field] = body[field];
		} else if (method === 'POST' && part === 'files') {
			addFile(project, body);
		} else if (method === 'DELETE' && part === 'files') {
			if (!project.files.some((item) => item.id === file)) return [404, { error: 'The file was not found.' }];
			project.files = project.files.filter((item) => item.id !== file);
		} else if (method === 'DELETE') {
			projects = projects.filter((item) => item.id !== id);
			const count = conversations(id);
			changed();
			return [200, { ok: true, conversations: count }];
		} else return null;
		project.revision += 1;
		project.updated_at = Date.now();
		changed();
		return [200, shown(project)];
	}

	reset();
	return { reset, handle, state: () => ({ revision }) };
}
