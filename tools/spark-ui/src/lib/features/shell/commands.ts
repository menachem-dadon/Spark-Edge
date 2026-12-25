// The commands of the palette (Ctrl+K). The list follows the approved prototype.
import type { IconName } from '$lib/design-system/icons';
import type { MessageKey, Params } from '$lib/i18n';
import type { LibraryModel, RuntimeModel } from '$lib/api/types';
import { levelAtLeast, type Level, type ThemeChoice } from '$lib/state/preferences.svelte';
import type { SettingEntry } from '$lib/features/settings/setting-index';
import { visibleAreas, type AreaId } from './areas';

export type CommandGroup = 'actions' | 'conversations' | 'projects' | 'models' | 'settings' | 'goto';

export const groupOrder: readonly CommandGroup[] = ['actions', 'conversations', 'projects', 'models', 'settings', 'goto'];

export interface Command {
	id: string;
	group: CommandGroup;
	icon: IconName;
	label: string;
	hint?: string;
	// Shortcut shown at the end of the row, such as "Ctrl N".
	keys?: string;
	run: () => void;
	// A conversation that was found: where the text is in it, and the time of its last message.
	snippet?: string;
	// The found text is the name of an attached file.
	file?: boolean;
	// How many messages have the words.
	matches?: number;
	time?: number;
	// It puts the focus somewhere by itself.
	leaves?: boolean;
}

export interface FoundConversation {
	id: string;
	name: string;
	pinned?: boolean;
	updated_at?: number;
	snippet?: string;
	match?: 'name' | 'message' | 'file';
	matches?: number;
	message?: string;
	project?: string;
}

export interface CommandContext {
	t(key: MessageKey, params?: Params): string;
	level: Level;
	library: readonly LibraryModel[];
	runtime: readonly RuntimeModel[];
	// The conversations, newest first (pinned ones lead the list of the chat too).
	conversations?: readonly FoundConversation[];
	projects?: readonly { id: string; name: string }[];
	// The OpenAI-compatible address of the local API.
	apiUrl: string;
	go(href: string): void;
	setTheme(theme: ThemeChoice): void;
	copyApiUrl(): void;
	downloadDiagnostics(): void;
	restartServer(): void;
	// Loads the model again with its saved settings.
	reloadModel(id: string): void;
	// The first-run wizard, again.
	openOnboarding(): void;
	openPrompts(): void;
	openExport(): void;
	openBin(): void;
	newProject(): void;
	// An empty conversation, outside of any project.
	newChat(): void;
	// A new comparison of two models.
	compare(): void;
}

// Only a loaded or loading model gets a state word; a model that is not loaded gets none.
function statusHint(ctx: CommandContext, id: string): string | undefined {
	const status = ctx.runtime.find((model) => model.id === id)?.status.value;
	if (status === 'loaded' || status === 'sleeping') return ctx.t('cmd.modelLoaded');
	if (status === 'loading') return ctx.t('cmd.modelLoading');
	return undefined;
}

// A conversation. When messages in it have the words of the search, find opens it at the first of them.
export function conversationCommand(ctx: Pick<CommandContext, 't' | 'go'>, conversation: FoundConversation, find?: (id: string, message: string) => void): Command {
	const { id, message, matches } = conversation;
	return {
		id: `conv.${conversation.id}`,
		group: 'conversations',
		icon: conversation.pinned ? 'pin' : 'chat',
		label: conversation.name || ctx.t('chat.untitled'),
		snippet: conversation.snippet,
		file: conversation.match === 'file',
		matches,
		time: conversation.updated_at,
		run: () => (find && message && matches ? find(id, message) : ctx.go(`#/chat/${id}`))
	};
}

// A setting that the search found, with its topic. The level is told when the setting does not show in the level of now.
export function settingCommand(ctx: Pick<CommandContext, 't' | 'level'>, entry: SettingEntry, open: (entry: SettingEntry) => void): Command {
	const topic = ctx.t(`settings.${entry.panel}`);
	const level = entry.min === 'basic' || levelAtLeast(ctx.level, entry.min) ? '' : ctx.t(entry.min === 'developer' ? 'level.developer' : 'level.advanced');
	return { id: `setting.${entry.title}`, group: 'settings', icon: 'settings', label: ctx.t(entry.title), hint: level ? `${topic}, ${ctx.t('settings.inLevel', { level })}` : topic, leaves: true, run: () => open(entry) };
}

export function buildCommands(ctx: CommandContext): Command[] {
	const { t } = ctx;
	const settings = (id: string, icon: IconName, label: MessageKey, panel: string, hint?: MessageKey): Command => ({
		id: `settings.${id}`,
		group: 'settings',
		icon,
		label: t(label),
		hint: hint ? t(hint) : undefined,
		run: () => ctx.go(`#/settings/${panel}`)
	});
	const commands: Command[] = [
		{ id: 'new-chat', group: 'actions', icon: 'compose', label: t('cmd.newChat'), keys: 'Ctrl N', run: () => ctx.newChat() },
		{ id: 'connect-agent', group: 'actions', icon: 'link', label: t('cmd.connectAgent'), hint: t('cmd.connectAgentHint'), run: () => ctx.go('#/agents') },
		{ id: 'add-mcp', group: 'actions', icon: 'plug', label: t('cmd.addMcp'), run: () => ctx.go('#/tools/servers') },
		{ id: 'copy-api', group: 'actions', icon: 'copy', label: t('cmd.copyApi'), hint: ctx.apiUrl, run: () => ctx.copyApiUrl() },
		{ id: 'diagnostics', group: 'actions', icon: 'download', label: t('cmd.diagnostics'), run: () => ctx.downloadDiagnostics() },
		{ id: 'restart-server', group: 'actions', icon: 'refresh', label: t('cmd.restartServer'), hint: t('cmd.restartServerHint'), run: () => ctx.restartServer() },
		{ id: 'onboarding', group: 'actions', icon: 'hex', label: t('cmd.onboarding'), run: () => ctx.openOnboarding() },
		{ id: 'compare', group: 'actions', icon: 'columns', label: t('cmd.compare'), hint: t('cmd.compareHint'), run: () => ctx.compare() },
		{ id: 'prompts', group: 'actions', icon: 'book', label: t('cmd.prompts'), hint: t('cmd.promptsHint'), run: () => ctx.openPrompts() },
		{ id: 'export', group: 'actions', icon: 'download', label: t('cmd.export'), hint: t('cmd.exportHint'), run: () => ctx.openExport() },
		{ id: 'new-project', group: 'actions', icon: 'folder', label: t('cmd.newProject'), run: () => ctx.newProject() },
		{ id: 'bin', group: 'actions', icon: 'trash', label: t('cmd.bin'), run: () => ctx.openBin() }
	];
	for (const project of ctx.projects ?? []) {
		const count = (ctx.conversations ?? []).filter((item) => item.project === project.id).length;
		commands.push({ id: `project.${project.id}`, group: 'projects', icon: 'folder', label: project.name, hint: t('project.conversationCount', { count }), run: () => ctx.go(`#/chat/project/${project.id}`) });
	}
	// Before a search the palette offers the pinned conversations and the most recent ones. A search looks in all of them.
	const recent = [...(ctx.conversations ?? [])].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))).slice(0, 8);
	for (const conversation of recent) commands.push(conversationCommand(ctx, conversation));
	// A model that compares texts loads only for the program that asks for it.
	const running = ctx.runtime.filter((model) => model.status.value === 'loaded' && !ctx.library.find((item) => item.id === model.id)?.purpose);
	const loaded = running.find((model) => model.sparkmoe?.last_loaded) ?? running[0];
	if (loaded) {
		const name = ctx.library.find((model) => model.id === loaded.id)?.display_name ?? loaded.id;
		const label = t('cmd.reload', { model: name });
		commands.push({ id: 'reload', group: 'actions', icon: 'power', label, run: () => ctx.reloadModel(loaded.id) });
	}
	commands.push(
		{ id: 'theme-dark', group: 'actions', icon: 'moon', label: t('cmd.dark'), run: () => ctx.setTheme('dark') },
		{ id: 'theme-light', group: 'actions', icon: 'sun', label: t('cmd.light'), run: () => ctx.setTheme('light') }
	);
	for (const model of ctx.library) {
		if (!model.available || model.draft_only) continue;
		commands.push({ id: `model.${model.id}`, group: 'models', icon: 'models', label: model.display_name, hint: statusHint(ctx, model.id), run: () => ctx.go(`#/models/${encodeURIComponent(model.id)}`) });
	}
	commands.push(
		{ id: 'download', group: 'models', icon: 'download', label: t('cmd.download'), run: () => ctx.go('#/discover') },
		settings('appearance', 'palette', 'cmd.appearance', 'appearance', 'cmd.appearanceHint'),
		settings('level', 'gauge', 'cmd.level', 'general', 'cmd.levelHint'),
		settings('chat', 'chat', 'cmd.chatSettings', 'chat', 'cmd.chatSettingsHint'),
		settings('voice', 'mic', 'cmd.voice', 'voice', 'cmd.voiceHint'),
		settings('storage', 'folder', 'cmd.storage', 'storage', 'cmd.storageHint'),
		settings('engine', 'cpu', 'cmd.engine', 'engine'),
		settings('privacy', 'shield', 'cmd.privacy', 'privacy', 'cmd.privacyHint'),
		settings('keys', 'keyboard', 'cmd.keys', 'keys')
	);
	// "Go to" lists the areas of the rail with their Alt shortcut, except the first two that have their own commands.
	const visible = visibleAreas(ctx.level);
	const goto: { id: AreaId; icon: IconName; label: MessageKey }[] = [
		{ id: 'agents', icon: 'agents', label: 'screen.agents' },
		{ id: 'tools', icon: 'plug', label: 'screen.tools' },
		{ id: 'server', icon: 'server', label: 'screen.server' },
		{ id: 'activity', icon: 'activity', label: 'screen.activity' }
	];
	for (const item of goto) {
		const index = visible.findIndex((area) => area.id === item.id);
		if (index < 0) continue;
		commands.push({ id: `goto.${item.id}`, group: 'goto', icon: item.icon, label: t(item.label), keys: `Alt ${index + 1}`, run: () => ctx.go(`#/${item.id}`) });
	}
	if (levelAtLeast(ctx.level, 'advanced')) commands.push({ id: 'goto.logs', group: 'goto', icon: 'file', label: t('cmd.logs'), run: () => ctx.go('#/activity/logs') });
	if (levelAtLeast(ctx.level, 'developer')) commands.push({ id: 'goto.gallery', group: 'goto', icon: 'grid', label: t('screen.gallery'), run: () => ctx.go('#/gallery') });
	return commands;
}

// Keeps the commands whose name, hint or group name has the text, in group order.
export function filterCommands(commands: readonly Command[], query: string, groupLabel: (group: CommandGroup) => string): Command[] {
	const needle = query.trim().toLocaleLowerCase();
	const matches = needle ? commands.filter((command) => `${command.label} ${command.hint ?? ''} ${groupLabel(command.group)}`.toLocaleLowerCase().includes(needle)) : [...commands];
	return groupOrder.flatMap((group) => matches.filter((command) => command.group === group));
}
