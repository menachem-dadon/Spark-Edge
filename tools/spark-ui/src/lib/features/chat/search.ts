// How the search compares texts, as the manager does it (conversations.cpp): big and small English letters are the same, and
// the points and accents of Hebrew do not count.
const MARKS = /[\u0591-\u05BD\u05BF\u05C1\u05C2\u05C4\u05C5\u05C7]/g;

export interface Match {
	at: number;
	length: number;
}

export function foldSearch(text: string): string {
	return text.replace(MARKS, '').replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

// Where each letter that is not a point is in the text.
function placesOf(text: string): number[] {
	const marks = new Set([...text.matchAll(MARKS)].map((match) => match.index));
	return Array.from({ length: text.length }, (_, index) => index).filter((index) => !marks.has(index));
}

// Every place in the text that has the words, one after the other. A match covers the points of its letters.
export function matchesIn(text: string, query: string): Match[] {
	const needle = foldSearch(query.trim());
	const folded = foldSearch(text);
	const result: Match[] = [];
	if (!needle) return result;
	let places: number[] | null = null;
	for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + needle.length)) {
		if (folded.length === text.length) {
			result.push({ at, length: needle.length });
			continue;
		}
		places ??= placesOf(text);
		const start = places[at] ?? 0;
		result.push({ at: start, length: (places[at + needle.length] ?? text.length) - start });
	}
	return result;
}
