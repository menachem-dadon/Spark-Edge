// The code of the other screens comes in the background while the computer is free, one screen at a time, so a press on the rail
// finds it there (wave UI-17).
import { preloadCode } from '$app/navigation';

// In the order of their use. The first seconds belong to the first screen.
export const aheadScreens = ['/#/chat', '/#/models', '/#/settings', '/#/discover', '/#/server', '/#/tools', '/#/activity', '/#/agents'] as const;
export const AHEAD_AFTER_MS = 2000;
// While a model writes or loads, or the battery is saved, nothing comes. This long after, it is asked again.
export const AHEAD_PAUSE_MS = 1000;

export interface AheadTools {
	load: (path: string) => Promise<unknown>;
	idle: (run: () => void) => void;
}

const browserTools: AheadTools = {
	load: preloadCode,
	idle: (run) => void requestIdleCallback(run, { timeout: 5000 })
};

// Returns a function that stops it.
export function loadAhead(busy: () => boolean, { load, idle }: AheadTools = browserTools, paths: readonly string[] = aheadScreens): () => void {
	let stopped = false;
	let next = 0;
	let timer: ReturnType<typeof setTimeout>;
	const step = () => {
		if (stopped || next >= paths.length) return;
		if (busy()) return void (timer = setTimeout(step, AHEAD_PAUSE_MS));
		idle(() => {
			if (stopped) return;
			if (busy()) return void (timer = setTimeout(step, AHEAD_PAUSE_MS));
			// A screen that did not come loads when the user goes to it.
			load(paths[next++]!).then(step, step);
		});
	};
	timer = setTimeout(step, AHEAD_AFTER_MS);
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}

// A shortcut that goes to a screen (Alt with a digit) has no pointer over its button before it.
export function loadNow(hrefs: readonly string[], load: AheadTools['load'] = preloadCode): void {
	for (const href of hrefs) load(`/${href}`).catch(() => undefined);
}
