// The projects for the whole window. The manager keeps them, so every window shows the same ones.
import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import { estimateText } from '$lib/features/chat/compaction';
import { countTokens } from '$lib/features/chat/engine';
import { attachmentText, projectText, type ProjectContext } from '$lib/features/chat/request';
import type { LiveState } from '$lib/state/live.svelte';
import { firstOr } from '$lib/state/opening.svelte';
import type { Project, ProjectContent, ProjectFields, ProjectFileInput } from './types';

// How much of the context a project takes. Not exact: the model does not run, so the numbers are a careful guess.
export interface ProjectSize {
	total: number;
	files: number;
	byFile: Record<string, number>;
	exact: boolean;
}

export class ProjectStore {
	list = $state<Project[]>([]);
	loaded = $state(false);
	error = $state('');
	#revision = -1;
	#reading: Promise<void> | null = null;
	// The text of the files, for each project that was used in this window.
	#contents = new Map<string, { revision: number; content: Promise<ProjectContent> }>();

	constructor(readonly live: LiveState) {}

	// Reads the list when it is needed, and again after another window changed it.
	load(again = false): Promise<void> {
		if (!again && this.loaded && this.#revision === this.live.projects) return Promise.resolve();
		if (this.#reading) {
			// The read that runs now may have started before the last change.
			const wanted = this.live.projects;
			return this.#reading.then(() => (this.#revision < wanted ? this.load() : undefined));
		}
		this.#reading = this.#read().finally(() => (this.#reading = null));
		return this.#reading;
	}

	async #read(): Promise<void> {
		try {
			const result = await firstOr('projects');
			this.list = result.projects;
			this.#revision = result.revision;
			this.loaded = true;
			this.error = '';
		} catch (reason) {
			this.error = reason instanceof Error ? reason.message : String(reason);
		}
	}

	find(id: string | undefined): Project | undefined {
		return id ? this.list.find((project) => project.id === id) : undefined;
	}

	// The project with the text of its files.
	content(id: string, revision: number): Promise<ProjectContent> {
		const known = this.#contents.get(id);
		if (known?.revision === revision) return known.content;
		const content = api.getProject(id);
		this.#contents.set(id, { revision, content });
		content.catch(() => this.#contents.delete(id));
		return content;
	}

	// What the model gets of a project, as it is now. A project that was deleted adds nothing.
	async context(id: string): Promise<ProjectContext | undefined> {
		await this.load();
		const project = this.find(id);
		if (!project) {
			// Without the list the answer would go on without the instructions, and nobody would know.
			if (!this.loaded) throw new Error(this.error);
			return undefined;
		}
		const { instructions, files } = await this.content(id, project.revision);
		return { instructions, files };
	}

	async size(project: Project, model: string): Promise<ProjectSize> {
		const { instructions, files } = await this.content(project.id, project.revision);
		const all = projectText({ instructions, files });
		const guess = estimateText(all);
		const count = model && all ? await countTokens({ model, messages: [{ role: 'user', content: all }] }) : null;
		const ratio = count === null || guess === 0 ? 1 : count / guess;
		const byFile = Object.fromEntries(files.map((file) => [file.id, Math.round(estimateText(attachmentText('Project file', file.name, file.text)) * ratio)]));
		return { total: count ?? guess, files: Object.values(byFile).reduce((sum, tokens) => sum + tokens, 0), byFile, exact: count !== null };
	}

	#keep(project: Project): Project {
		const known = this.list.some((item) => item.id === project.id);
		this.list = known ? this.list.map((item) => (item.id === project.id ? project : item)) : [...this.list, project];
		return project;
	}

	async create(fields: ProjectFields, files: ProjectFileInput[] = []): Promise<Project> {
		return this.#keep(await api.createProject({ ...fields, files }));
	}

	// known is the project as the user saw it. A change of something else in another window, such as a new file, does not refuse
	// the save. A change of the same field does.
	async save(known: Project, changes: Partial<ProjectFields>): Promise<Project> {
		try {
			return this.#keep(await api.updateProject(known.id, changes, known.revision));
		} catch (reason) {
			if (!(reason instanceof ApiError) || reason.status !== 409) throw reason;
			await this.load(true);
			const now = this.find(known.id);
			if (!now || (Object.keys(changes) as (keyof ProjectFields)[]).some((key) => now[key] !== known[key])) throw reason;
			return this.#keep(await api.updateProject(known.id, changes, now.revision));
		}
	}

	async addFile(id: string, file: ProjectFileInput): Promise<Project> {
		return this.#keep(await api.addProjectFile(id, file));
	}

	async removeFile(id: string, file: string): Promise<Project> {
		return this.#keep(await api.removeProjectFile(id, file));
	}

	async remove(id: string): Promise<void> {
		try {
			await api.deleteProject(id);
		} catch (reason) {
			// Another window deleted it a moment ago.
			if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
		}
		this.list = this.list.filter((item) => item.id !== id);
		this.#contents.delete(id);
	}
}

const KEY = Symbol('projects');

export function setProjects(store: ProjectStore): ProjectStore {
	setContext(KEY, store);
	return store;
}

export function useProjects(): ProjectStore {
	const store = getContext<ProjectStore | undefined>(KEY);
	if (!store) throw new Error('useProjects needs the root layout above it.');
	return store;
}
