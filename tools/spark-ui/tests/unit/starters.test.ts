import { describe, expect, it } from 'vitest';
import { icons } from '$lib/design-system/icons';
import { StarterDeck, starterInputs, starters } from '$lib/features/chat/starters';

const rng = (seed: number) => () => {
	seed = (1664525 * seed + 1013904223) >>> 0;
	return seed / 0x100000000;
};

describe('chat starter catalog', () => {
	it('has distinct bilingual requests with matching previews and valid icons', () => {
		expect(new Set(starters.map((task) => task.id)).size).toBe(starters.length);
		for (const task of starters) {
			expect(icons[task.icon]).toBeTruthy();
			for (const locale of ['he', 'en'] as const) {
				const { preview, prompt } = task[locale];
				expect(preview).toMatch(/\S+[.!?]$/);
				expect(prompt).not.toMatch(/\{\{|\[.*\]|\.\.\./);
				expect(prompt.startsWith(`${preview} `)).toBe(true);
				expect(prompt.slice(preview.length).trim()).not.toBe('');
			}
			expect(task.he.prompt).toMatch(/[א-ת]/);
			expect(task.en.prompt).toMatch(/[A-Za-z]/);
		}
		for (const locale of ['he', 'en'] as const) expect(new Set(starters.map((task) => task[locale].preview)).size).toBe(starters.length);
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
