import { describe, expect, it, vi } from 'vitest';
import type { LibraryModel, RuntimeModel } from '$lib/api/types';
import { areaOfRoute, visibleAreas } from '$lib/features/shell/areas';
import { buildCommands, filterCommands, groupOrder, type CommandContext } from '$lib/features/shell/commands';
import { translate } from '$lib/i18n';
import type { Level } from '$lib/state/preferences.svelte';

function model(id: string, extra: Partial<LibraryModel> = {}): LibraryModel {
	return { id, display_name: id, path: id, size_bytes: 1, favorite: false, available: true, missing: false, draft_only: false, ...extra };
}

function context(level: Level, extra: Partial<CommandContext> = {}): CommandContext {
	return {
		t: (key, params) => translate('he', key, params),
		level,
		library: [],
		runtime: [],
		apiUrl: 'http://127.0.0.1:7272/v1',
		go: vi.fn(),
		setTheme: vi.fn(),
		copyApiUrl: vi.fn(),
		downloadDiagnostics: vi.fn(),
		restartServer: vi.fn(),
		reloadModel: vi.fn(),
		openOnboarding: vi.fn(),
		openPrompts: vi.fn(),
		openExport: vi.fn(),
		openBin: vi.fn(),
		newProject: vi.fn(),
		newChat: vi.fn(),
		soon: vi.fn(),
		...extra
	};
}

const groupLabel = (group: string) => translate('he', `palette.group.${group}` as 'palette.group.actions');

describe('areas', () => {
	it('shows tools, server and activity from the advanced level', () => {
		expect(visibleAreas('basic').map((area) => area.id)).toEqual(['chat', 'models', 'agents', 'settings']);
		expect(visibleAreas('advanced').map((area) => area.id)).toEqual(['chat', 'models', 'agents', 'tools', 'server', 'activity', 'settings']);
	});

	it('finds the area of a route', () => {
		expect(areaOfRoute('/chat')).toBe('chat');
		expect(areaOfRoute('/models/[[id]]')).toBe('models');
		expect(areaOfRoute('/discover')).toBe('models');
		expect(areaOfRoute('/settings/[[panel]]')).toBe('settings');
		expect(areaOfRoute('/gallery')).toBeNull();
		expect(areaOfRoute(null)).toBeNull();
	});
});

describe('command palette', () => {
	it('has every command of the prototype at the developer level', () => {
		const ids = buildCommands(context('developer')).map((command) => command.id);
		expect(ids).toEqual(
			expect.arrayContaining(['new-chat', 'connect-agent', 'add-mcp', 'copy-api', 'diagnostics', 'restart-server', 'onboarding', 'compare', 'prompts', 'export', 'new-project', 'bin', 'theme-dark', 'theme-light', 'download', 'settings.appearance', 'settings.level', 'settings.chat', 'settings.voice', 'settings.storage', 'settings.engine', 'settings.privacy', 'settings.keys', 'goto.agents', 'goto.tools', 'goto.server', 'goto.activity', 'goto.logs', 'goto.gallery'])
		);
	});

	it('numbers the Alt shortcuts by the rail of the level', () => {
		const basic = buildCommands(context('basic'));
		expect(basic.find((command) => command.id === 'goto.agents')?.keys).toBe('Alt 3');
		expect(basic.some((command) => command.id === 'goto.tools' || command.id === 'goto.logs' || command.id === 'goto.gallery')).toBe(false);
		const advanced = buildCommands(context('advanced'));
		expect(advanced.find((command) => command.id === 'goto.activity')?.keys).toBe('Alt 6');
		expect(advanced.some((command) => command.id === 'goto.gallery')).toBe(false);
	});

	it('marks commands of later waves and says so when chosen', () => {
		const ctx = context('basic');
		const compare = buildCommands(ctx).find((command) => command.id === 'compare')!;
		expect(compare.soon).toBe('UI-11');
		compare.run();
		expect(ctx.soon).toHaveBeenCalledWith('השוואת מודלים', 'UI-11');
		expect(ctx.go).not.toHaveBeenCalled();
	});

	it('runs the commands that work now', () => {
		const ctx = context('basic');
		const byId = (id: string) => buildCommands(ctx).find((command) => command.id === id)!;
		byId('theme-dark').run();
		expect(ctx.setTheme).toHaveBeenCalledWith('dark');
		byId('restart-server').run();
		expect(ctx.restartServer).toHaveBeenCalled();
		byId('copy-api').run();
		expect(ctx.copyApiUrl).toHaveBeenCalled();
		expect(byId('copy-api').hint).toBe('http://127.0.0.1:7272/v1');
		byId('settings.privacy').run();
		expect(ctx.go).toHaveBeenLastCalledWith('#/settings/privacy');
		byId('download').run();
		expect(ctx.go).toHaveBeenLastCalledWith('#/discover');
	});

	it('lists the models of the library, marks only a loaded one, without draft or broken ones (wave UI-8.4)', () => {
		const runtime: RuntimeModel[] = [{ id: 'qwen', status: { value: 'loaded' } }];
		const ctx = context('basic', { library: [model('qwen', { display_name: 'Qwen4' }), model('gemma'), model('draft', { draft_only: true }), model('broken', { available: false })], runtime });
		const models = buildCommands(ctx).filter((command) => command.group === 'models' && command.id.startsWith('model.'));
		expect(models.map((command) => [command.label, command.hint])).toEqual([
			['Qwen4', 'טעון'],
			['gemma', undefined]
		]);
		models[0]!.run();
		expect(ctx.go).toHaveBeenCalledWith('#/models/qwen');
		// A loaded model can be reloaded (built in UI-3).
		const reload = buildCommands(ctx).find((command) => command.id === 'reload');
		expect(reload?.label).toBe('טעינה מחדש של Qwen4');
		expect(reload?.soon).toBeUndefined();
		reload?.run();
		expect(ctx.reloadModel).toHaveBeenCalledWith('qwen');
		expect(ctx.soon).not.toHaveBeenCalled();
	});

	it('finds commands by name, hint and group, in group order', () => {
		const commands = buildCommands(context('developer'));
		expect(filterCommands(commands, 'כהה', groupLabel).map((command) => command.id)).toEqual(['theme-dark']);
		expect(filterCommands(commands, 'codex', groupLabel).map((command) => command.id)).toEqual(['connect-agent']);
		expect(filterCommands(commands, 'מעבר אל', groupLabel).every((command) => command.group === 'goto')).toBe(true);
		expect(filterCommands(commands, 'zzzz', groupLabel)).toEqual([]);
		const all = filterCommands(commands, '', groupLabel);
		expect(all).toHaveLength(commands.length);
		const order = all.map((command) => groupOrder.indexOf(command.group));
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});
});
