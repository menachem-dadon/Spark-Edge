// How wide the side panels of the chat are. The user drags their edges, and the conversation always keeps room to read.

export interface PanelLimits {
	min: number;
	max: number;
	// What the program gives (tokens.ts).
	normal: number;
}

export const LIST: PanelLimits = { min: 220, max: 440, normal: 272 };
export const SETTINGS: PanelLimits = { min: 280, max: 480, normal: 312 };
// The least room of the conversation between its panels, and next to an artifact or a file.
const READABLE = 480;
const BESIDE = 400;
const SIDE_MIN = 320;

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface PanelWidths {
	list: number;
	settings: number;
	// The largest that each of them can be next to the other one.
	listMax: number;
	settingsMax: number;
}

// `room` is the width of the screen of the chat, or 0 before it is known. Null is a panel that the user did not change. In a window
// that became smaller, a panel gives back what it has over its normal width: first the settings, then the list.
export function panelWidths(room: number, open: { list: boolean; settings: boolean }, wanted: { list: number | null; settings: number | null }): PanelWidths {
	let list = wanted.list === null ? LIST.normal : within(wanted.list, LIST.min, LIST.max);
	let settings = wanted.settings === null ? SETTINGS.normal : within(wanted.settings, SETTINGS.min, SETTINGS.max);
	const free = room ? room - READABLE : Infinity;
	const taken = () => (open.list ? list : 0) + (open.settings ? settings : 0);
	if (open.settings) settings -= within(taken() - free, 0, Math.max(0, settings - SETTINGS.normal));
	if (open.list) list -= within(taken() - free, 0, Math.max(0, list - LIST.normal));
	return {
		list,
		settings,
		listMax: Math.max(list, Math.min(LIST.max, free - (open.settings ? settings : 0))),
		settingsMax: Math.max(settings, Math.min(SETTINGS.max, free - (open.list ? list : 0)))
	};
}

// An artifact or a file takes a part of the room beside the list. Null when the window has no room for another part than `normal`.
export function sideWidths(room: number, normal: number, share: number | null): PanelLimits & { width: number } | null {
	const max = room - BESIDE;
	if (max <= SIDE_MIN) return null;
	return { min: SIDE_MIN, max: Math.max(max, normal * room), normal: normal * room, width: share === null ? normal * room : within(share * room, SIDE_MIN, max) };
}
