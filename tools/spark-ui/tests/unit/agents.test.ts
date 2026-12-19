// Wave UI-6, the Agents screen: what each agent offers, which model is recommended and what the manager's codes mean.
import { describe, expect, it } from 'vitest';
import { ApiError } from '$lib/api/client';
import type { LibraryModel } from '$lib/api/types';
import { agentModels, blockingNote, connectionOf, descriptionOf, filesToSave, finishOf, inputOf, metaOf, modelHint, noteKeys, offerOf, problemText, recommendedModel } from '$lib/features/agents/agents';
import type { Agent, ConnectionPreview, SavedConnection } from '$lib/features/agents/types';
import { translate, type MessageKey, type Params } from '$lib/i18n';

const GB = 1024 ** 3;
const t = (key: MessageKey, params?: Params) => translate('en', key, params);
const agent = (extra: Partial<Agent> = {}): Agent => ({ id: 'codex', name: 'Codex CLI', installed: true, executable: '', version: 'codex-cli 0.98.0', support: 'supported', launch_supported: true, version_two: false, project: true, protocol: 'responses', host: null, install_url: '', ...extra });
const model = (id: string, size: number, metadata: LibraryModel['metadata'] = {}, extra: Partial<LibraryModel> = {}): LibraryModel => ({ id, display_name: id, path: `C:/${id}.gguf`, size_bytes: size * GB, favorite: false, available: true, missing: false, draft_only: false, metadata, ...extra });

describe('an agent', () => {
	it('offers the one thing that works for it', () => {
		expect(offerOf(agent())).toBe('connect');
		expect(offerOf(agent({ support: 'export' }))).toBe('export');
		expect(offerOf(agent({ support: 'manual', installed: false }))).toBe('address');
		expect(offerOf(agent({ installed: false }))).toBe('none');
		// OpenCode can get its file before it is installed.
		expect(offerOf(agent({ id: 'opencode', installed: false }))).toBe('export');
	});

	it('ends in a start, a save or a file', () => {
		expect(finishOf(agent())).toBe('run');
		expect(finishOf(agent({ id: 'smartiai', launch_supported: false }))).toBe('save');
		expect(finishOf(agent({ id: 'openclaw', launch_supported: false, installed: false }))).toBe('export');
		expect(finishOf(agent({ support: 'export', launch_supported: false }))).toBe('export');
	});

	it('shows its version, its editor or that it is missing', () => {
		expect(metaOf(agent(), t)).toBe(t('agents.metaVersion', { version: '0.98.0' }));
		expect(metaOf(agent({ version: '2.1.3 (Claude Code)' }), t)).toBe(t('agents.metaVersion', { version: '2.1.3' }));
		expect(metaOf(agent({ version: '' }), t)).toBe(t('agents.metaInstalled'));
		expect(metaOf(agent({ host: 'VS Code', version: '' }), t)).toContain('VS Code');
		expect(metaOf(agent({ installed: false }), t)).toBe(t('agents.metaMissing'));
		expect(metaOf(agent({ support: 'manual' }), t)).toBe(t('agents.metaVersion', { version: '0.98.0' }));
		expect(metaOf(agent({ installed: false, detection: 'incomplete' }), t)).toBe(t('agents.metaIncomplete'));
		expect(offerOf(agent({ manual_detection_only: true }))).toBe('address');
	});

	it('explains OpenCode by whether it is installed and which version it has', () => {
		expect(descriptionOf(agent({ id: 'opencode' }))).toBe('agents.desc.opencode');
		expect(descriptionOf(agent({ id: 'opencode', installed: false }))).toBe('agents.desc.opencodeMissing');
		expect(descriptionOf(agent({ id: 'opencode', version_two: true }))).toBe('agents.desc.opencode2');
		expect(descriptionOf(agent({ id: 'something-new' }))).toBeNull();
	});

	it('gives the settings file, and the start script only to an installed agent', () => {
		const preview: ConnectionPreview = { files: [{ name: 'opencode.json', content: '' }, { name: 'models.json', content: '' }, { name: 'launch.cmd', content: '' }], arguments: [], notes: [], launch_supported: true, settings_file: '' };
		expect(filesToSave(agent(), preview).map((item) => item.name)).toEqual(['opencode.json', 'launch.cmd']);
		expect(filesToSave(agent({ installed: false }), preview).map((item) => item.name)).toEqual(['opencode.json']);
	});
});

describe('a saved connection', () => {
	const saved = (id: string, last: number | null): SavedConnection => ({ id, connector: 'codex', model_id: 'm', project_dir: 'D:\\x', last_launch_ms: last });

	it('is the one that ran last', () => {
		expect(connectionOf(agent(), [saved('a', null), saved('b', 5), saved('c', 3)])?.id).toBe('b');
		expect(connectionOf(agent({ id: 'continue' }), [saved('a', 1)])).toBeUndefined();
	});

	it('is sent again with every field', () => {
		expect(inputOf(saved('a', 1))).toEqual({ connector: 'codex', model_id: 'm', project_dir: 'D:\\x', launch_arguments: '', include_favorites: false, experimental: false });
	});
});

describe('the model of an agent', () => {
	const tools = { supports_tools: true, context_length: 131072 };

	it('is the largest one with tools and a long context that stays in memory', () => {
		const models = [model('small', 2, tools), model('good', 6, tools), model('no-tools', 7, { supports_tools: false, context_length: 131072 }), model('short', 7, { supports_tools: true, context_length: 4096 }), model('draft', 7, tools, { draft_only: true })];
		expect(recommendedModel(models, 16 * GB)?.id).toBe('good');
		expect(recommendedModel([model('no-tools', 7)], 16 * GB)).toBeUndefined();
		// a tiny model only when there is no other, also when the other one reads from the drive
		const drive = model('drive', 20, { ...tools, expert_count: 128, expert_used_count: 8, params: 35e9 });
		expect(recommendedModel([model('small', 2, tools), drive], 16 * GB)?.id).toBe('drive');
		expect(recommendedModel([model('tiny', 3, { ...tools, params: 2e9 }), drive], 16 * GB)?.id).toBe('drive');
		expect(recommendedModel([model('small', 2, tools)], 16 * GB)?.id).toBe('small');
		expect(agentModels([...models, model('gone', 1, tools, { missing: true })]).map((item) => item.id)).not.toContain('gone');
	});

	it('gets an honest sentence about tools, context and speed', () => {
		expect(modelHint(model('A', 4, tools), 16 * GB, undefined, 12.5, 'en', t)).toContain('12.5');
		expect(modelHint(model('A', 4, { supports_tools: false }), 16 * GB, undefined, undefined, 'en', t)).toContain(t('agent.hintNoTools', { model: 'A' }));
		expect(modelHint(model('A', 4), 16 * GB, undefined, undefined, 'en', t)).toContain(t('agent.hintToolsUnknown', { model: 'A' }));
		expect(modelHint(model('A', 4, { supports_tools: true, context_length: 8192 }), 16 * GB, undefined, undefined, 'en', t)).toContain('8K');
	});
});

describe('the codes of the manager', () => {
	it('become notes and problems in plain words', () => {
		expect(noteKeys(['responses', 'small-context', 'no-launch'])).toEqual(['agent.note.small-context', 'agent.note.no-launch']);
		expect(blockingNote(['small-context'])).toBeNull();
		expect(blockingNote(['settings-missing'])).toBe('agent.bad.settings-missing');
		expect(problemText(new ApiError(409, 'SmartiAI is open', 'program-running'), 'SmartiAI', 'en', t)).toBe(t('agent.bad.program-running', { agent: 'SmartiAI' }));
		// A code of errors.json has its own text.
		expect(problemText(new ApiError(503, 'x', 'SE-ENGINE-CRASHED'), 'Codex', 'en', t)).not.toContain('SE-ENGINE');
		expect(problemText(new TypeError('fetch failed'), 'Codex', 'en', t)).toBe(t('errors.offline'));
	});
});
