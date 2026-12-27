// Signs of Markdown that wait for their other half while an answer is written. "**two words" shows as bold from its first word, and
// not as two stars that turn into bold later: the text would jump. Only the last line can have such signs. The text of the message
// itself does not change.

const FENCE = /^[ \t]*(?:```|~~~)/gm;
const SIGNS = /[*_~`]/;
const WORD = /[\p{L}\p{N}]/u;

// The text with every open sign of its last line closed.
export function closeSigns(text: string): string {
	const start = text.lastIndexOf('\n') + 1;
	const line = text.slice(start);
	if (!SIGNS.test(line)) return text;
	// Code shows as it is.
	if ((text.match(FENCE)?.length ?? 0) % 2) return text;
	const open: string[] = [];
	let kept = line.trimEnd();
	let code = '';
	for (let at = 0; at < kept.length; ) {
		const sign = kept[at]!;
		if (sign === '\\') {
			at += 2;
			continue;
		}
		if (!SIGNS.test(sign)) {
			at++;
			continue;
		}
		let end = at;
		while (kept[end] === sign) end++;
		let run = kept.slice(at, end);
		const before = kept[at - 1] ?? ' ';
		const after = kept[end] ?? '';
		if (sign === '`') {
			const close = closingTicks(kept, end, run.length);
			if (close < 0) {
				// Nothing is inside it yet.
				if (!after) kept = kept.slice(0, at);
				else code = run;
				break;
			}
			at = close;
			continue;
		}
		at = end;
		if (sign === '~' && run.length !== 2) continue;
		// A sign inside a word is a part of it, as in snake_case or in 2*3. Two stars may follow a letter, as after a Hebrew prefix.
		const inside = WORD.test(before) && WORD.test(after) && (sign === '_' || run.length === 1);
		if (!/\s/.test(before) && open.some((item) => item[0] === sign) && !(sign === '_' && WORD.test(after))) {
			while (run && open.some((item) => item[0] === sign)) {
				const last = open.findLastIndex((item) => item[0] === sign);
				const size = Math.min(open[last]!.length, run.length);
				run = run.slice(size);
				const left = open[last]!.slice(size);
				open.splice(last, open.length - last, ...(left ? [left] : []));
			}
		} else if (!after) {
			// It opens something that did not come yet.
			kept = kept.slice(0, end - run.length).trimEnd();
		} else if (!/\s/.test(after) && !inside) open.push(run);
	}
	if (!open.length && !code && kept.length === line.trimEnd().length) return text;
	return text.slice(0, start) + kept + code + open.reverse().join('');
}

function closingTicks(text: string, from: number, size: number): number {
	for (let at = text.indexOf('`', from); at >= 0; at = text.indexOf('`', at)) {
		let end = at;
		while (text[end] === '`') end++;
		if (end - at === size) return end;
		at = end;
	}
	return -1;
}
