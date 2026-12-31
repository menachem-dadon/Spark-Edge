// Every setting of the settings screen, for its search and for the search window (Ctrl+K). It loads with the first search. A test
// reads the panels and fails when a setting in them is missing here, or stands in another group or level.
import type { Locale, MessageKey, Messages } from '$lib/i18n';
import { en } from '$lib/i18n/messages/en';
import { he } from '$lib/i18n/messages/he';
import { heHelp } from '$lib/i18n/messages/he-help';
import { foldSearch } from '$lib/features/chat/search';
import type { Level } from '$lib/state/preferences.svelte';
import type { SettingsPanel } from './panels';

// The name of a setting, its description ('' without one), the lowest detail level that shows it, and another text whose words
// lead to it.
type Row = readonly [title: MessageKey, description?: MessageKey | '', min?: Level, more?: MessageKey];

export interface SettingEntry {
	panel: SettingsPanel;
	group: MessageKey;
	title: MessageKey;
	min: Level;
}

// The topics in their order, and in each one its groups and their settings.
const index: Partial<Record<SettingsPanel, Partial<Record<MessageKey, readonly Row[]>>>> = {
	general: {
		'general.interface': [
			['general.language', 'general.languageDesc'],
			['general.level', 'general.levelDesc']
		],
		'general.computer': [
			['general.startup', 'general.startupDesc'],
			['general.background', 'general.backgroundDesc'],
			['general.defaultModel', 'general.defaultModelDesc'],
			['general.battery', 'general.batteryDesc'],
			['general.onboarding', 'general.onboardingDesc']
		],
		'general.windows': [
			['general.notifications', 'general.notificationsDesc'],
			['general.quickAsk', 'general.quickAskDesc']
		]
	},
	appearance: {
		'ap.theme': [
			['ap.themeRow', 'ap.themeDesc'],
			['ap.mica', 'ap.micaDesc']
		],
		'ap.reading': [
			['ap.scale', 'ap.scaleDesc'],
			['ap.width', 'ap.widthDesc'],
			['ap.motion', 'ap.motionDesc']
		],
		'ap.layout': [
			['ap.tabs', 'ap.tabsDesc', 'advanced']
		],
		'ap.names': [
			['ap.namesRow', 'ap.namesDesc', 'advanced']
		],
		'ap.developer': [
			['ap.css', 'ap.cssDesc', 'developer']
		]
	},
	chat: {
		'cs.newChat': [
			['cs.system', 'cs.systemDesc'],
			['cs.reasoning', 'cs.reasoningDesc'],
			['cs.reasonUnit', '', 'advanced'],
			['chat.reasonLow', 'cs.reasonLimitDesc', 'advanced'],
			['chat.reasonMedium', 'cs.reasonLimitDesc', 'advanced'],
			['chat.reasonHigh', 'cs.reasonLimitDesc', 'advanced'],
			['chat.reasonMax', 'cs.reasonLimitDesc', 'advanced'],
			['cs.metaUser'],
			['cs.metaLocale', 'cs.metaLocaleDesc']
		],
		'smp.lengthStop': [
			['chat.maxTokens', 'cs.maxTokensDesc', 'advanced'],
			['chat.stopStrings', 'cs.stopDesc', 'advanced'],
			['cs.backendSampling', 'cs.backendSamplingDesc', 'developer']
		],
		'cs.writing': [
			['cs.sendKey', 'cs.sendKeyDesc'],
			['cs.pasteToFile', 'cs.pasteToFileDesc'],
			['cs.imageSize', 'cs.imageSizeDesc'],
			['cs.pdfImages', 'cs.pdfImagesDesc'],
			['cs.pdfDpi', 'cs.pdfDpiDesc', 'advanced'],
			['cs.liveMarkdown', 'cs.liveMarkdownDesc', 'advanced'],
			['cs.copyPlain', 'cs.copyPlainDesc', 'developer']
		],
		'cs.display': [
			['cs.thinkingView', 'cs.thinkingLineDesc', 'basic', 'cs.thinkingTimeline'],
			['cs.thinkingHebrew', 'cs.thinkingHebrewDesc'],
			['cs.stats', 'cs.statsDesc'],
			['cs.statsAll', 'cs.statsAllDesc', 'advanced'],
			['cs.autoScroll', 'cs.autoScrollDesc'],
			['cs.fullHeight', 'cs.fullHeightDesc', 'advanced'],
			['cs.userMarkdown', 'cs.userMarkdownDesc', 'advanced'],
			['cs.continue', 'cs.continueDesc', 'advanced'],
			['cs.thinkingMarkdown', 'cs.thinkingMarkdownDesc', 'advanced'],
			['cs.showSystem', 'cs.showSystemDesc', 'advanced']
		],
		'cs.long': [
			['cs.compact', 'cs.compactDesc'],
			['cs.compactAt', 'cs.compactAtDesc', 'advanced', 'cs.compact'],
			['cs.compactKeep', 'cs.compactKeepDesc', 'developer', 'cs.compact'],
			['cs.compactPrompt', 'cs.compactPromptDesc', 'developer', 'cs.compact']
		],
		'cs.titles': [
			['cs.titleMode', 'cs.titleModeDesc'],
			['cs.titleTemplate', 'cs.titleTemplateDesc', 'developer']
		],
		'cs.developer': [
			['cs.rawOutput', 'cs.rawOutputDesc', 'developer'],
			['cs.preEncode', 'cs.preEncodeDesc', 'developer'],
			['cs.excludeReasoning', 'cs.excludeReasoningDesc', 'developer'],
			['cs.rawSwitch', 'cs.rawSwitchDesc', 'developer'],
			['cs.customJson', 'cs.customJsonDesc', 'developer']
		]
	},
	voice: {
		'voice.recording': [
			['voice.mode', 'voice.modeDesc'],
			['voice.microphone'],
			['voice.micButton', 'voice.micButtonDesc']
		],
		'voice.transcription': [
			['voice.language', 'voice.languageDesc'],
			['voice.model', 'voice.modelHebrew'],
			['voice.transcripts', 'voice.transcriptsDesc']
		],
		'voice.quality': [
			['voice.boost', 'voice.boostDesc', 'advanced'],
			['voice.noise', 'voice.noiseDesc', 'advanced'],
			['voice.echo', 'voice.echoDesc', 'advanced'],
			['voice.gain', 'voice.gainDesc', 'advanced']
		]
	},
	storage: {
		'storage.folders': [
			['storage.addFolder', 'storage.addFolderDesc']
		],
		'storage.downloads': [
			['storage.downloadFolder'],
			['storage.verify', 'storage.verifyDesc'],
			['storage.huggingface', 'storage.huggingfaceDesc'],
			['storage.account', 'storage.accountDesc', 'advanced']
		],
		'storage.diskCache': [
			['storage.diskCacheOn', 'storage.diskCacheOnDesc'],
			['storage.diskCacheMax', 'storage.diskCacheMaxDesc']
		]
	},
	engine: {
		'engine.engines': [
			['engine.default', 'engine.defaultDesc', 'advanced'],
			['engine.version', 'engine.versionDesc', 'developer']
		],
		'engine.performance': [
			['engine.priority', 'engine.priorityDesc', 'advanced'],
			['engine.reserve', 'engine.reserveDesc', 'advanced']
		]
	},
	privacy: {
		'data.conversations': [
			['data.transfer', 'data.transferDesc'],
			['export.setting', 'export.settingDesc'],
			['data.backup', 'data.backupDesc'],
			['data.bin', 'data.binDesc'],
			['data.copy', 'data.copyDesc'],
			['data.old', 'data.oldNot']
		],
		'data.settingsFile': [
			['data.settingsTransfer', 'data.settingsTransferDesc', 'advanced']
		],
		'data.logs': [
			['data.retention', 'data.retentionDesc'],
			['data.logSize', 'data.logSizeDesc'],
			['data.logLevel', 'data.logLevelDesc', 'developer'],
			['data.logContent', 'data.logContentDesc', 'developer'],
			['data.updates', 'data.updatesDesc']
		],
		'data.delete': [
			['data.deleteAll', 'data.deleteAllDesc'],
			['data.reset', 'data.resetDesc']
		]
	},
	keys: {
		'keys.general': [['keys.palette'], ['keys.newChat'], ['keys.settings'], ['keys.areas'], ['keys.quickAsk']],
		'keys.chat': [['keys.composer'], ['keys.send'], ['keys.newLine'], ['keys.stop'], ['keys.regenerate'], ['keys.copyLast'], ['keys.inspector'], ['keys.prompts'], ['keys.menu'], ['keys.move']]
	}
};

interface Indexed extends SettingEntry {
	// The name in both languages, and all the words that belong to the setting.
	name: string;
	all: string;
}

const textOf = (key: MessageKey | '' | undefined) => (key ? [{ ...he, ...heHelp }, en] : []).map((messages: Partial<Messages>) => {
	const message = messages[key as MessageKey]!;
	return foldSearch((typeof message === 'string' ? message : message.other).replace(/\{\w+\}/g, ' '));
}).join('\n');

export const settingEntries: readonly Indexed[] = Object.entries(index).flatMap(([panel, groups]) =>
	Object.entries(groups).flatMap(([group, rows]) => rows.map(([title, description, min = 'basic', more]): Indexed => {
		const name = textOf(title);
		return { panel: panel as SettingsPanel, group: group as MessageKey, title, min, name, all: [name, textOf(description), textOf(group as MessageKey), textOf(more)].join('\n') };
	}))
);

// The start of a Hebrew word without the ending that changes with the sentence (-ot, -im, -a, -at), so "compaction" finds
// "compaction of the conversation" too. And the Hebrew hyphen (maqaf) separates words.
const stemOf = (word: string) => /^([\u05d0-\u05ea]{3,})(?:\u05d5\u05ea|\u05d9\u05dd|\u05d4|\u05ea)$/.exec(word)?.[1] ?? word;

// The settings that have every word of the search, in both languages. The ones that have them in their name come first. One
// letter is in almost every description, so it looks only in the names. A setting of the Hebrew window is not in the others.
export function findSettings(query: string, locale: Locale = 'he'): SettingEntry[] {
	const words = foldSearch(query).split(/[\s\-\u05be]+/).filter(Boolean);
	if (!words.length) return [];
	const stems = words.map(stemOf);
	const found = new Set<Indexed>();
	for (const field of words.join('').length < 2 ? (['name'] as const) : (['name', 'all'] as const)) {
		for (const parts of [words, stems]) {
			for (const entry of settingEntries) if (parts.every((part) => entry[field].includes(part))) found.add(entry);
		}
	}
	return [...found].filter(({ title }) => locale === 'he' || title !== 'cs.thinkingHebrew');
}
