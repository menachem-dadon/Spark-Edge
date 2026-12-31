// The topics of the settings screen, in the order of the approved prototype.
import type { MessageKey } from '$lib/i18n';

export type SettingsPanel = 'general' | 'appearance' | 'chat' | 'voice' | 'storage' | 'engine' | 'privacy' | 'keys' | 'about';

export interface SettingsTopic {
	id: SettingsPanel;
	label: MessageKey;
	// More words that lead to the topic. Its settings are in setting-index.ts.
	keywords: readonly MessageKey[];
}

export const settingPanels: readonly SettingsTopic[] = [
	{ id: 'general', label: 'settings.general', keywords: ['cmd.level'] },
	{ id: 'appearance', label: 'settings.appearance', keywords: ['cmd.appearanceHint'] },
	{ id: 'chat', label: 'settings.chat', keywords: ['cmd.chatSettingsHint'] },
	{ id: 'voice', label: 'settings.voice', keywords: ['cmd.voiceHint'] },
	{ id: 'storage', label: 'settings.storage', keywords: ['cmd.storageHint', 'storage.folders'] },
	{ id: 'engine', label: 'settings.engine', keywords: ['engine.hardware', 'engine.measure', 'engine.engines'] },
	{ id: 'privacy', label: 'settings.privacy', keywords: ['cmd.privacyHint'] },
	{ id: 'keys', label: 'settings.keys', keywords: [] },
	{ id: 'about', label: 'settings.about', keywords: ['about.version', 'about.check', 'about.licenses'] }
];

let last: SettingsPanel = 'general';

// The topic of a route, such as #/settings/storage. Without one, the screen opens on the last topic of this window, and at first
// on General.
export function panelOf(value: string | undefined): SettingsPanel {
	const named = settingPanels.find((item) => item.id === value)?.id;
	return named ? (last = named) : value ? 'general' : last;
}
