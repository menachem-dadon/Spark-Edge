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
	{ id: 'general', label: 'settings.general', keywords: ['cmd.level'] },
	{ id: 'appearance', label: 'settings.appearance', keywords: ['cmd.appearanceHint'] },
	{ id: 'chat', label: 'settings.chat', keywords: ['cmd.chatSettingsHint'] },
	{ id: 'voice', label: 'settings.voice', keywords: ['cmd.voiceHint'] },
	{
		id: 'storage',
		label: 'settings.storage',
		keywords: ['storage.folders', 'storage.downloadFolder', 'storage.verify', 'storage.huggingface', 'storage.account', 'storage.diskCache', 'storage.diskCacheMax']
	},
	{ id: 'engine', label: 'settings.engine', keywords: [] },
	{ id: 'privacy', label: 'settings.privacy', keywords: ['cmd.privacyHint', 'data.transfer', 'data.transferDesc'] },
	{ id: 'keys', label: 'settings.keys', keywords: [] },
	{ id: 'about', label: 'settings.about', keywords: [] }
];

// The topic of a route, such as #/settings/storage. Without one, the screen opens on Appearance as in the prototype.
export function panelOf(value: string | undefined): SettingsPanel {
	return settingPanels.find((item) => item.id === value)?.id ?? 'appearance';
}
