// Settings > Appearance, kept by the manager with the UI preferences under "appearance", so every window looks the same.
// The theme and the level have keys of their own (preferences.svelte.ts).

export type ReadingWidth = 640 | 760 | 920;

// What the model list and the model picker show next to a model name (2.6, 2.7).
export interface ModelNameOptions {
	// Models of one maker, such as Google or Alibaba, under one heading. Off: one flat list in the chosen order.
	vendor: boolean;
	// Icons for vision, tools and thinking.
	capabilities: boolean;
	// The quantization, such as Q4_K_M.
	quant: boolean;
	// The quantization and speculative decoding also on the button of the picker.
	quantOnPicker: boolean;
	// The organization that published the file, such as unsloth.
	org: boolean;
	// Every tag, also the aliases of a model.
	allTags: boolean;
	// The file name in place of the short name.
	fullName: boolean;
}

export interface Appearance {
	// Mica behind the title bar and the rail, in the desktop window on Windows 11.
	mica: boolean;
	// The text of the messages, in percent: 90 to 130.
	textScale: number;
	readingWidth: ReadingWidth;
	reduceMotion: boolean;
	// The list of conversations opens again with the chat screen (2.4).
	sidebarPinned: boolean;
	names: ModelNameOptions;
	// Developer: CSS on top of the design of Spark Edge (2.8).
	customCss: string;
}

export const readingWidths: readonly ReadingWidth[] = [640, 760, 920];
export const CUSTOM_CSS_LIMIT = 20_000;

export const appearanceDefaults: Appearance = {
	mica: true,
	textScale: 100,
	readingWidth: 760,
	reduceMotion: false,
	sidebarPinned: true,
	names: { vendor: false, capabilities: true, quant: true, quantOnPicker: false, org: false, allTags: false, fullName: false },
	customCss: ''
};

const nameKeys = Object.keys(appearanceDefaults.names) as (keyof ModelNameOptions)[];

function record(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

// The stored value, with every missing or broken field at its default. Another window may have written anything.
export function readAppearance(stored: unknown): Appearance {
	const value = record(stored);
	const names = record(value.names);
	const flag = (input: unknown, fallback: boolean) => (typeof input === 'boolean' ? input : fallback);
	const scale = typeof value.textScale === 'number' && Number.isFinite(value.textScale) ? Math.round(value.textScale / 5) * 5 : appearanceDefaults.textScale;
	return {
		mica: flag(value.mica, appearanceDefaults.mica),
		textScale: Math.min(130, Math.max(90, scale)),
		readingWidth: readingWidths.includes(value.readingWidth as ReadingWidth) ? (value.readingWidth as ReadingWidth) : appearanceDefaults.readingWidth,
		reduceMotion: flag(value.reduceMotion, appearanceDefaults.reduceMotion),
		sidebarPinned: flag(value.sidebarPinned, appearanceDefaults.sidebarPinned),
		names: Object.fromEntries(nameKeys.map((key) => [key, flag(names[key], appearanceDefaults.names[key])])) as unknown as ModelNameOptions,
		customCss: typeof value.customCss === 'string' ? value.customCss.slice(0, CUSTOM_CSS_LIMIT) : ''
	};
}

// The value to store after a change: only what differs from the defaults, so a later default applies to the rest.
export function storedAppearance(current: Appearance, patch: Partial<Omit<Appearance, 'names'>> & { names?: Partial<ModelNameOptions> }): Record<string, unknown> {
	const next: Appearance = { ...current, ...patch, names: { ...current.names, ...patch.names } };
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(appearanceDefaults) as (keyof Appearance)[]) {
		if (key === 'names') continue;
		if (next[key] !== appearanceDefaults[key]) result[key] = next[key];
	}
	const names: Record<string, boolean> = {};
	for (const key of nameKeys) if (next.names[key] !== appearanceDefaults.names[key]) names[key] = next.names[key];
	if (Object.keys(names).length) result.names = names;
	return result;
}
