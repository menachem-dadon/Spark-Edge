// The topics of the settings screen, in the order of the approved prototype.
import type { MessageKey } from '$lib/i18n';

export type SettingsPanel = 'general' | 'appearance' | 'chat' | 'voice' | 'storage' | 'engine' | 'privacy' | 'keys' | 'about';

export interface SettingsTopic {
	id: SettingsPanel;
	label: MessageKey;
	// The settings in the topic, so the search finds the topic by any of them.
	keywords: readonly MessageKey[];
}

export const settingPanels: readonly SettingsTopic[] = [
	{
		id: 'general',
		label: 'settings.general',
		keywords: ['cmd.level', 'general.language', 'general.level', 'general.startup', 'general.background', 'general.defaultModel', 'general.battery', 'general.onboarding', 'general.notifications', 'general.quickAsk']
	},
	{
		id: 'appearance',
		label: 'settings.appearance',
		keywords: ['cmd.appearanceHint', 'ap.themeRow', 'ap.mica', 'ap.scale', 'ap.width', 'ap.motion', 'ap.tabs', 'ap.names', 'ap.css']
	},
	{ id: 'chat', label: 'settings.chat', keywords: ['cmd.chatSettingsHint'] },
	{ id: 'voice', label: 'settings.voice', keywords: ['cmd.voiceHint', 'voice.microphone', 'voice.model'] },
	{
		id: 'storage',
		label: 'settings.storage',
		keywords: ['storage.folders', 'storage.downloadFolder', 'storage.verify', 'storage.huggingface', 'storage.account', 'storage.diskCache', 'storage.diskCacheMax']
	},
	{ id: 'engine', label: 'settings.engine', keywords: ['engine.hardware', 'engine.measure', 'engine.engines', 'engine.default', 'engine.version', 'engine.priority', 'engine.reserve'] },
	{
		id: 'privacy',
		label: 'settings.privacy',
		keywords: ['cmd.privacyHint', 'data.transfer', 'data.transferDesc', 'data.backup', 'data.bin', 'data.old', 'data.settingsTransfer', 'data.retention', 'data.logContent', 'data.updates', 'data.deleteAll', 'data.reset']
	},
	{ id: 'keys', label: 'settings.keys', keywords: ['keys.palette', 'keys.newChat', 'keys.regenerate', 'keys.copyLast'] },
	{ id: 'about', label: 'settings.about', keywords: ['about.version', 'about.check', 'about.licenses'] }
];

// The topic of a route, such as #/settings/storage. Without one, the screen opens on General, the first topic.
export function panelOf(value: string | undefined): SettingsPanel {
	return settingPanels.find((item) => item.id === value)?.id ?? 'general';
}
