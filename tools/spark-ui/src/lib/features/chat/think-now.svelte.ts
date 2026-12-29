// What a folded thinking shows while the model thinks: the opening of the line it writes now, in Hebrew where the dictionary knows it.
import { untrack } from 'svelte';
import { useUiScope } from '$lib/state/ui-scope';

export interface ThinkStep {
	id: number;
	text: string;
}

// A line stays long enough to be read.
const STAYS_MS = 2200;
const LOOK_MS = 200;
// The timeline shows three lines, and one more on its way out.
const KEPT = 4;

// Gives the line of a thinking that is still written, or '' while there is none. A line is translated once, when it comes.
export type Reader = (thinking: string) => string;

// The dictionary is large, so it loads with the first thinking that needs it.
export async function loadReader(hebrew: boolean): Promise<Reader> {
	const [{ stepOf, shown }, words] = await Promise.all([import('./think-steps'), hebrew ? import('$lib/i18n/thinking/think-hebrew') : undefined]);
	let line = '';
	let said = '';
	return (thinking) => {
		const next = stepOf(thinking);
		if (!next || next === line) return said;
		line = next;
		const found = words?.hebrewStep(next);
		// A line that says nothing leaves the one before it in its place.
		if (found?.how !== 'empty') said = found?.text || shown(next);
		return said;
	};
}

export class ThinkNow {
	// The last lines, the newest at the end. Two lines that read the same are one.
	steps = $state.raw<ThinkStep[]>([]);
	#count = 0;

	add(text: string): boolean {
		if (!text || text === this.steps.at(-1)?.text) return false;
		this.steps = [...this.steps, { id: ++this.#count, text }].slice(-KEPT);
		return true;
	}
}

// Call it while the component is created. live: the thinking is written now, and it is folded.
export function thinkNow(text: () => string, live: () => boolean, hebrew: () => boolean): ThinkNow {
	const now = new ThinkNow();
	const scope = useUiScope();
	$effect(() => {
		if (!live() || scope.away) return;
		let read: Reader | undefined;
		let timer = 0;
		let changed = -Infinity;
		let ended = false;
		const look = () => {
			timer = 0;
			if (read && now.add(read(untrack(text)))) changed = performance.now();
		};
		// Without this code there is only the word and the time.
		loadReader(hebrew()).then((reader) => {
			if (ended) return;
			read = reader;
			look();
		}, () => undefined);
		$effect(() => {
			text();
			timer ||= window.setTimeout(look, Math.max(LOOK_MS, changed + STAYS_MS - performance.now()));
		});
		return () => {
			ended = true;
			clearTimeout(timer);
		};
	});
	return now;
}
