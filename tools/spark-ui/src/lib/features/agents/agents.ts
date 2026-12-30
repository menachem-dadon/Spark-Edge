// What the Agents screen shows about an agent and about the model it will use. Plain functions, so the tests can check every case.
import { ApiError } from '$lib/api/client';
import { describeError, errorText } from '$lib/api/errors';
import type { LibraryModel, ModelRecommendation } from '$lib/api/types';
import { libraryFit, type Fit } from '$lib/features/models/fit';
import '$lib/i18n/messages/he-agents';
import { capabilitiesOf, forChat } from '$lib/features/models/model-info';
import { contextLabel } from '$lib/features/models/profile';
import { formatNumber } from '$lib/format';
import type { Locale, MessageKey, Params } from '$lib/i18n';
import type { Agent, ConnectionInput, ConnectionPreview, SavedConnection } from './types';

type Translate = (key: MessageKey, params?: Params) => string;

// Agents send long instructions, so a shorter context leaves little room for the work.
export const AGENT_CONTEXT = 32768;

// Only these agents can list more than one model.
const withModelList = new Set(['claude-code', 'continue', 'opencode', 'openclaw']);

export const listsModels = (agent: Agent) => withModelList.has(agent.id);

// Spark Edge only prepares a file for it: an export agent, or one that is not installed yet.
export const exportsOnly = (agent: Agent) => agent.support === 'export' || !agent.installed;

// These keep the model in their own settings file, so connecting changes that file.
export const changesSettings = (agent: Agent) => agent.id === 'smartiai' || agent.id === 'openclaw';

// What the last step of the window does: open the agent, only save its settings, or give the user the files.
export type AgentFinish = 'run' | 'save' | 'export';

export const finishOf = (agent: Agent): AgentFinish => (agent.support !== 'export' && agent.launch_supported ? 'run' : agent.installed && changesSettings(agent) ? 'save' : 'export');

// The files the user gets: the settings file of the agent, and for an installed agent that does not open from here also its start script.
// models.json is a list for the records of Spark Edge.
export function filesToSave(agent: Agent, preview: ConnectionPreview): ConnectionPreview['files'] {
	const files = preview.files.filter((item) => item.name !== 'models.json');
	return agent.support === 'export' || !agent.installed ? files.slice(0, 1) : files;
}

// A saved connection as it was sent, to write it again.
export function inputOf(saved: SavedConnection): ConnectionInput {
	return {
		connector: saved.connector,
		model_id: saved.model_id,
		project_dir: saved.project_dir,
		launch_arguments: saved.launch_arguments ?? '',
		include_favorites: saved.include_favorites ?? false,
		experimental: saved.experimental ?? false
	};
}

// What the card offers: connect, export a settings file, or only the address of the server.
export type AgentOffer = 'connect' | 'export' | 'address' | 'none';

export function offerOf(agent: Agent): AgentOffer {
	if (agent.support === 'manual' || agent.manual_detection_only) return 'address';
	if (agent.support === 'export') return 'export';
	if (agent.installed) return 'connect';
	return agent.id === 'opencode' ? 'export' : 'none';
}

const descriptions: Record<string, MessageKey> = {
	'claude-code': 'agents.desc.claude-code',
	codex: 'agents.desc.codex',
	smartiai: 'agents.desc.smartiai',
	continue: 'agents.desc.continue',
	opencode: 'agents.desc.opencode',
	openclaw: 'agents.desc.openclaw',
	'codex-desktop': 'agents.desc.codex-desktop',
	'claude-desktop': 'agents.desc.claude-desktop',
	'opencode-desktop': 'agents.desc.opencode-desktop',
	aider: 'agents.desc.aider',
	pi: 'agents.desc.pi',
	cline: 'agents.desc.cline',
	'kilo-code': 'agents.desc.kilo-code',
	goose: 'agents.desc.goose',
	'hermes-agent': 'agents.desc.hermes-agent'
};

export function descriptionOf(agent: Agent): MessageKey | null {
	if (agent.id === 'opencode') return agent.version_two ? 'agents.desc.opencode2' : agent.installed ? 'agents.desc.opencode' : 'agents.desc.opencodeMissing';
	return descriptions[agent.id] ?? null;
}

export function metaOf(agent: Agent, t: Translate): string {
	if (agent.detection === 'incomplete') return t('agents.metaIncomplete');
	if (!agent.installed) return t('agents.metaMissing');
	if (agent.host) return t('agents.metaExtension', { host: agent.host });
	// "2.1.3 (Claude Code)" -> "2.1.3"
	const version = /\d+(?:\.\d+)+\S*/.exec(agent.version)?.[0] ?? '';
	return version ? t('agents.metaVersion', { version }) : t('agents.metaInstalled');
}

// The connection the card tells about: the one that ran last, or the only one.
export function connectionOf(agent: Agent, connections: readonly SavedConnection[]): SavedConnection | undefined {
	return connections.filter((item) => item.connector === agent.id).reduce<SavedConnection | undefined>((best, item) => (!best || (item.last_launch_ms ?? 0) > (best.last_launch_ms ?? 0) ? item : best), undefined);
}

// The models an agent can use.
export function agentModels(models: readonly LibraryModel[]): LibraryModel[] {
	return models.filter((model) => model.available && !model.missing && forChat(model));
}

// A tiny model answers fast but loses its way in the many steps of an agent.
const tiny = (model: LibraryModel) => (model.metadata?.params ? model.metadata.params < 4e9 : model.size_bytes < 2.5 * 1024 ** 3);

// The model the window recommends: it can call tools, has a long context and fits this computer. The largest one that stays in memory
// comes first, after it one that reads from the drive, and a tiny one only when there is no other.
export function recommendedModel(models: readonly LibraryModel[], memoryBytes: number): LibraryModel | undefined {
	const rank: Record<Fit, number> = { ok: 0, tight: 0, ssd: 1, none: 2 };
	const good = agentModels(models)
		.filter((model) => capabilitiesOf(model).tools && (model.metadata?.context_length ?? 0) >= AGENT_CONTEXT)
		.map((model) => ({ model, small: Number(tiny(model)), fit: rank[libraryFit(model, memoryBytes).fit] }))
		.filter((item) => item.fit < 2);
	good.sort((a, b) => a.small - b.small || a.fit - b.fit || b.model.size_bytes - a.model.size_bytes);
	return good[0]?.model;
}

// The text under the model: what an agent needs, whether this model has it, and how it runs on this computer.
export function modelHint(model: LibraryModel, memoryBytes: number, plan: ModelRecommendation | undefined, tokensPerSecond: number | undefined, locale: Locale, t: Translate): string {
	const parts = [t('agent.hint')];
	const tools = model.metadata?.supports_tools;
	const context = plan?.ctx_size || (model.metadata?.context_length ?? 0);
	const name = model.display_name;
	if (tools === false) parts.push(t('agent.hintNoTools', { model: name }));
	else if (tools !== true) parts.push(t('agent.hintToolsUnknown', { model: name }));
	else if (context > 0 && context < AGENT_CONTEXT) parts.push(t('agent.hintShort', { model: name, context: contextLabel(context) }));
	else parts.push(t('agent.hintBoth', { model: name }));
	const { fit } = libraryFit(model, memoryBytes);
	if (fit === 'none') parts.push(t('agent.runsSlow'));
	else {
		const drive = fit === 'ssd';
		if (tokensPerSecond) parts.push(t(drive ? 'agent.runsDriveSpeed' : 'agent.runsMemorySpeed', { speed: formatNumber(locale, tokensPerSecond) }));
		else parts.push(t(drive ? 'agent.runsDrive' : 'agent.runsMemory'));
	}
	return parts.join(' ');
}

const notes: Record<string, MessageKey> = {
	'continue-import': 'agent.note.continue-import',
	'small-context': 'agent.note.small-context',
	'not-installed': 'agent.note.not-installed',
	'no-launch': 'agent.note.no-launch'
};

// The notes of the manager that the window does not already say in another place.
export function noteKeys(codes: readonly string[]): MessageKey[] {
	return codes.flatMap((code) => (notes[code] ? [notes[code]] : []));
}

const problems: Record<string, MessageKey> = {
	'settings-missing': 'agent.bad.settings-missing',
	'settings-unreadable': 'agent.bad.settings-unreadable',
	'program-running': 'agent.bad.program-running',
	'model-missing': 'agent.bad.model-missing',
	'folder-missing': 'agent.bad.folder-missing',
	'arguments-invalid': 'agent.bad.arguments-invalid',
	'no-launch': 'agent.bad.no-launch',
	'launch-failed': 'agent.bad.launch-failed'
};

// A problem that keeps the settings from being written, known already from the preview.
export function blockingNote(codes: readonly string[]): MessageKey | null {
	const code = codes.find((item) => item === 'settings-missing' || item === 'settings-unreadable');
	return (code && problems[code]) || null;
}

export function problemText(error: unknown, agent: string, locale: Locale, t: Translate): string {
	const key = error instanceof ApiError && error.code ? problems[error.code] : undefined;
	return key ? t(key, { agent }) : errorText(describeError(error, locale));
}
