import { describe, expect, it } from 'vitest';
import { icons } from '$lib/design-system/icons';
import { StarterDeck, starterInputs, starters } from '$lib/features/chat/starters';

const rng = (seed: number) => () => {
	seed = (1664525 * seed + 1013904223) >>> 0;
	return seed / 0x100000000;
};

describe('chat starter catalog', () => {
	it('has distinct bilingual requests with matching previews and valid icons', () => {
		expect(starters.filter((task) => task.needs === 'none').length).toBeGreaterThanOrEqual(40);
		expect(new Set(starters.map((task) => task.id)).size).toBe(starters.length);
		for (const task of starters) {
			expect(icons[task.icon]).toBeTruthy();
			for (const locale of ['he', 'en'] as const) {
				const { preview, prompt } = task[locale];
				// A box holds a short title, so it has no full stop. After a "…" the user goes on in the same line, and the box has no
				// sign to delete first. After a ":" the text comes in a line of its own.
				expect(preview).toMatch(/[^\s.!?]$/);
				expect(preview.length).toBeLessThanOrEqual(64);
				expect(prompt).not.toMatch(/\{\{|\[.*\]|\.\.\./);
				if (preview.endsWith('…')) expect(prompt).toBe(`${preview.slice(0, -1)} `);
				else if (preview.endsWith(':')) expect(prompt).toBe(`${preview}\n`);
				else expect(prompt).toMatch(/^.+\. \S.+\.$/);
				expect(prompt).not.toMatch(/: $/);
				expect(prompt.startsWith(preview.replace('…', ''))).toBe(true);
			}
			expect(task.he.prompt).toMatch(/[א-ת]/);
			expect(task.en.prompt).toMatch(/[A-Za-z]/);
		}
		for (const locale of ['he', 'en'] as const) expect(new Set(starters.map((task) => task[locale].preview)).size).toBe(starters.length);
	});

	it('does not ask the model to ask for what the user can write at once', () => {
		for (const task of starters) {
			expect(task.he.prompt).not.toMatch(/שאל אותי|בקש ממני|שאל מה|שאל מי|להדביק/);
			expect(task.en.prompt).not.toMatch(/ask me to paste|ask for the/i);
			// Both languages wait for the same thing.
			for (const sign of [':', '…']) expect(task.he.preview.endsWith(sign)).toBe(task.en.preview.endsWith(sign));
			// They ask the model to do something ("translate"), and do not name the action ("to translate").
			expect(task.he.prompt).not.toMatch(/(^|[.:] )ל(סכם|הסביר|תאר|העתיק|תרגם|נסח|תקן|למד|שפר|מצוא|חלק|כתוב|ציין|הציג|שמור|התחיל|הדגיש|שאול|הראות) /);
		}
	});

	it('keeps a draft stable, avoids immediate repetition across sessions, and limits choices to one per domain', () => {
		localStorage.clear();
		const first = new StarterDeck(localStorage, rng(11));
		const choices = first.visible([]);
		expect(choices).toHaveLength(3);
		expect(new Set(choices.map((task) => task.domain)).size).toBe(3);
		expect(first.visible([])).toEqual(choices);
		first.reset();
		expect(first.visible([]).map((task) => task.id).some((id) => choices.some((task) => task.id === id))).toBe(false);
		const later = new StarterDeck(localStorage, rng(11)).visible([]);
		expect(later.map((task) => task.id).some((id) => choices.some((task) => task.id === id))).toBe(false);
	});

	it('still shows three distinct domains, including an attachment task, when every choice has been used', () => {
		localStorage.setItem('spark-edge.chat.starter-history', JSON.stringify(starters.map((item) => item.id)));
		const deck = new StarterDeck(localStorage, rng(24));
		const choices = deck.visible(['document']);
		expect(choices).toHaveLength(3);
		expect(new Set(choices.map((item) => item.domain)).size).toBe(3);
		expect(choices.some((item) => item.needs === 'document')).toBe(true);
	});

	it('only suggests a document or image task when its input exists and keeps the other domains', () => {
		const deck = new StarterDeck(undefined, rng(24));
		const choices = deck.visible([]);
		expect(choices.every((item) => item.needs === 'none')).toBe(true);
		expect(starterInputs([{ type: 'image', name: 'missing' }])).toEqual([]);
		const withImage = deck.visible(starterInputs([{ type: 'image', name: 'image', attachment: 'asset' }]));
		expect(withImage.some((item) => item.needs === 'image')).toBe(true);
		expect(withImage.filter((item) => choices.includes(item))).toHaveLength(2);
		const withFile = deck.visible(starterInputs([{ type: 'text', name: 'notes', text: 'notes' }]));
		expect(withFile.some((item) => item.needs === 'document')).toBe(true);
		expect(new Set(withFile.map((item) => item.domain)).size).toBe(3);
		expect(deck.visible([])).toEqual(choices);
	});
});
