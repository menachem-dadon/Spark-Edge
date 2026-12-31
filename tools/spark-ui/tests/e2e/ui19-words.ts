// What every setting says about itself (wave UI-19). "always": one line at every level, for a price, a risk or what cannot be taken
// back. "short": one line for the basic level only. "ask": only the "?". The whole explanation is in the "?" at every level.
import '../../src/lib/i18n/messages/he-activity';
import '../../src/lib/i18n/messages/he-agents';
import '../../src/lib/i18n/messages/he-discover';
import '../../src/lib/i18n/messages/he-help';
import { hasText, loadMessages, translate, type Locale, type MessageKey, type Params } from '../../src/lib/i18n';
import type { Level } from './helpers';

export type Kind = 'always' | 'short' | 'ask';
export type Row = [title: MessageKey, explains: MessageKey, kind: Kind, min?: Level, only?: Locale];
export interface Panel {
	route: string;
	min: Level;
	// Where its rows are.
	within: string;
	rows: Row[];
}

export const panels: Panel[] = [
	{
		route: 'settings/general', min: 'basic', within: '[data-panel="general"]',
		rows: [
			['general.language', 'general.languageDesc', 'ask'], ['general.level', 'general.levelDesc', 'short'], ['general.startup', 'general.startupDesc', 'ask'],
			['general.background', 'general.backgroundDesc', 'short'], ['general.defaultModel', 'general.defaultModelDesc', 'short'],
			['general.onboarding', 'general.onboardingDesc', 'ask'], ['general.quickAsk', 'general.quickAskDesc', 'short']
		]
	},
	{
		route: 'settings/appearance', min: 'basic', within: '[data-panel="appearance"]',
		rows: [
			['ap.themeRow', 'ap.themeDesc', 'ask'], ['ap.mica', 'ap.micaDesc', 'short'], ['ap.scale', 'ap.scaleDesc', 'ask'], ['ap.width', 'ap.widthDesc', 'ask'],
			['ap.motion', 'ap.motionDesc', 'short'], ['ap.tabs', 'ap.tabsDesc', 'ask', 'advanced'], ['ap.namesRow', 'ap.namesDesc', 'ask', 'advanced'], ['ap.css', 'ap.cssDesc', 'ask', 'developer']
		]
	},
	{
		route: 'settings/chat', min: 'basic', within: '[data-panel="chat"]',
		rows: [
			['cs.system', 'cs.systemDesc', 'short'], ['chat.maxTokens', 'cs.maxTokensDesc', 'ask', 'advanced'], ['chat.stopStrings', 'cs.stopDesc', 'ask', 'advanced'],
			['cs.pdfImages', 'cs.pdfImagesDesc', 'always'], ['cs.liveMarkdown', 'cs.liveMarkdownDesc', 'ask', 'advanced'], ['cs.thinkingHebrew', 'cs.thinkingHebrewDesc', 'ask', 'basic', 'he'],
			['cs.statsAll', 'cs.statsAllDesc', 'ask', 'advanced'], ['cs.compact', 'cs.compactDesc', 'always'], ['cs.compactKeep', 'cs.compactKeepDesc', 'ask', 'developer'],
			['cs.compactPrompt', 'cs.compactPromptDesc', 'ask', 'developer'], ['cs.titleMode', 'cs.titleModeDesc', 'ask']
		]
	},
	{ route: 'settings/voice', min: 'basic', within: '[data-panel="voice"]', rows: [['voice.mode', 'voice.modeDesc', 'short'], ['voice.micButton', 'voice.micButtonDesc', 'ask']] },
	{
		route: 'settings/storage', min: 'basic', within: '[data-panel="storage"]',
		rows: [
			['storage.addFolder', 'storage.addFolderDesc', 'always'], ['storage.verify', 'storage.verifyDesc', 'ask'], ['storage.huggingface', 'storage.huggingfaceDesc', 'always'],
			['storage.account', 'storage.accountDesc', 'always', 'advanced'], ['storage.diskCacheOn', 'storage.diskCacheOnDesc', 'short'], ['storage.diskCacheMax', 'storage.diskCacheMaxDesc', 'always']
		]
	},
	{
		route: 'settings/engine', min: 'advanced', within: '[data-panel="engine"]',
		rows: [['engine.default', 'engine.defaultDesc', 'ask', 'advanced'], ['engine.priority', 'engine.priorityDesc', 'always', 'advanced'], ['engine.reserve', 'engine.reserveDesc', 'ask', 'advanced']]
	},
	{
		route: 'settings/privacy', min: 'basic', within: '[data-panel="privacy"]',
		rows: [
			['data.transfer', 'data.transferDesc', 'short'], ['export.setting', 'export.settingDesc', 'always'], ['data.backup', 'data.backupDesc', 'short'], ['data.bin', 'data.binDesc', 'ask'],
			['data.settingsTransfer', 'data.settingsTransferDesc', 'always', 'advanced'], ['data.retention', 'data.retentionDesc', 'always'], ['data.logLevel', 'data.logLevelDesc', 'ask', 'developer'],
			['data.logContent', 'data.logContentDesc', 'always', 'developer']
		]
	},
	{
		route: 'models/qwen3-30b-a3b', min: 'basic', within: '.page-scroll',
		rows: [
			['row.context', 'row.contextDesc', 'short'], ['row.memory', 'row.memoryDesc', 'short'], ['row.mode', 'row.modeDesc', 'ask', 'advanced'], ['row.policy', 'row.policyDesc', 'ask', 'developer'],
			['row.slots', 'row.slotsDesc', 'ask', 'developer'], ['row.dense', 'row.denseDesc', 'ask', 'developer'], ['row.pagedLayers', 'row.pagedLayersDesc', 'ask', 'developer'],
			['row.direct', 'row.directDesc', 'ask', 'developer'], ['row.ioThreads', 'row.ioThreadsDesc', 'ask', 'developer'], ['row.overlap', 'row.overlapDesc', 'ask', 'developer'],
			['row.prefetch', 'row.prefetchDesc', 'ask', 'developer'], ['row.engine', 'row.engineDesc', 'ask', 'advanced'], ['row.gpuLayers', 'row.gpuLayersDesc', 'ask', 'advanced'],
			['row.gpuCache', 'row.gpuCacheDesc', 'ask', 'developer'], ['row.repack', 'row.repackDesc', 'always', 'developer'], ['row.kv', 'row.kvDesc', 'always', 'advanced'],
			['row.parallel', 'row.parallelDesc', 'ask', 'advanced'], ['row.promptCache', 'row.promptCacheDesc', 'ask', 'developer'], ['row.shift', 'row.shiftDesc', 'always', 'developer'],
			['row.checkpoints', 'row.checkpointsDesc', 'ask', 'developer'], ['row.reuse', 'row.reuseDesc', 'ask', 'developer'], ['row.reasoning', 'row.reasoningDesc', 'short']
		]
	},
	{
		route: 'tools/builtin', min: 'advanced', within: '#tools-panel',
		rows: [
			['builtin.computer', 'builtin.computerDesc', 'always'], ['builtin.javascript', 'builtin.javascriptDesc', 'always'], ['builtin.conversations', 'builtin.conversationsDesc', 'always'],
			['builtin.folderTitle', 'builtin.folderDesc', 'ask'], ['builtin.read', 'builtin.readDesc', 'always'], ['builtin.write', 'builtin.writeDesc', 'always'], ['builtin.shell', 'builtin.shellDesc', 'always'],
			['builtin.depth', 'builtin.depthDesc', 'always', 'developer']
		]
	},
	{
		route: 'tools/behavior', min: 'advanced', within: '#tools-panel',
		rows: [['behavior.mcp', 'behavior.mcpDesc', 'ask'], ['behavior.approve', 'behavior.approveDesc', 'always'], ['behavior.timeout', 'behavior.timeoutDesc', 'ask'], ['behavior.showContent', 'behavior.showContentDesc', 'ask']]
	},
	{
		route: 'server', min: 'advanced', within: '.page',
		rows: [
			['server.autoload', 'server.autoloadDesc', 'ask'], ['server.max', 'server.maxDesc', 'ask'], ['server.helper', 'server.helperDesc', 'always'], ['server.port', 'server.portDesc', 'ask'],
			['server.internalPort', 'server.internalPortDesc', 'ask', 'developer'], ['server.lan', 'server.lanDesc', 'always'], ['server.keys', 'server.keysDesc', 'always']
		]
	}
];

// One text, with "anything" in the place of its values.
export function pattern(locale: Locale, key: MessageKey): RegExp {
	const params = new Proxy({} as Params, { get: () => '\u0000', has: () => true, ownKeys: () => [] });
	const text = translate(locale, key, params).replace(/\{\w+\}/g, '\u0000');
	return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\u0000', '.*')}\\s*$`, 's');
}

export const words = async (locale: Locale) => {
	await loadMessages(locale);
	return (key: MessageKey, params?: Params) => translate(locale, key, params);
};

export const lineKey = (explains: MessageKey, kind: Kind): MessageKey | undefined => {
	const key = `${explains}.${kind}`;
	return kind !== 'ask' && hasText(key) ? key : undefined;
};
