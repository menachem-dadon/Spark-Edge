import { describe, expect, it } from 'vitest';
import { StarterDeck, starterInputs, starters } from '$lib/features/chat/starters';

const rng = (seed: number) => () => {
	seed = (1664525 * seed + 1013904223) >>> 0;
	return seed / 0x100000000;
};

describe('chat starter catalog', () => {
	it('has 300 distinctive tasks in 15 equally sized domains with complete text in both languages', () => {
		expect(starters).toHaveLength(300);
		expect(new Set(starters.map((task) => task.id)).size).toBe(300);
		const domains = new Map<string, number>();
		for (const task of starters) {
			domains.set(task.domain, (domains.get(task.domain) ?? 0) + 1);
			expect(task.icon).toBeTruthy();
			for (const locale of ['he', 'en'] as const) {
				expect(task[locale].title).not.toMatch(/^[\s]*$/);
				expect(task[locale].prompt).not.toMatch(/\{\{|\[.*\]|\.\.\./);
				expect(task[locale].prompt.length).toBeGreaterThan(task[locale].title.length);
			}
			expect(task.he.prompt).toMatch(/[א-ת]/);
			expect(task.en.prompt).toMatch(/[A-Za-z]/);
		}
		expect(domains.size).toBe(15);
		expect([...domains.values()]).toEqual(Array(15).fill(20));
		for (const locale of ['he', 'en'] as const) expect(new Set(starters.map((task) => task[locale].prompt)).size).toBe(300);
	});

	it('keeps a draft stable, avoids immediate repetition across sessions, and limits choices to one per domain', () => {
		localStorage.clear();
		const first = new StarterDeck(localStorage, rng(11));
		const choices = first.visible([]);
		expect(choices).toHaveLength(4);
		expect(new Set(choices.map((task) => task.domain)).size).toBe(4);
		expect(first.visible([])).toEqual(choices);
		first.reset();
		expect(first.visible([]).map((task) => task.id).some((id) => choices.some((task) => task.id === id))).toBe(false);
		const later = new StarterDeck(localStorage, rng(11)).visible([]);
		expect(later.map((task) => task.id).some((id) => choices.some((task) => task.id === id))).toBe(false);
	});

	it('only suggests a document or image task when its input exists and keeps the other domains', () => {
		const deck = new StarterDeck(undefined, rng(24));
		const choices = deck.visible([]);
		expect(choices.every((item) => item.needs === 'none')).toBe(true);
		expect(starterInputs([{ type: 'image', name: 'missing' }])).toEqual([]);
		const withImage = deck.visible(starterInputs([{ type: 'image', name: 'image', attachment: 'asset' }]));
		expect(withImage.some((item) => item.needs === 'image')).toBe(true);
		expect(withImage.filter((item) => choices.includes(item))).toHaveLength(3);
		const withFile = deck.visible(starterInputs([{ type: 'text', name: 'notes', text: 'notes' }]));
		expect(withFile.some((item) => item.needs === 'document')).toBe(true);
		expect(new Set(withFile.map((item) => item.domain)).size).toBe(4);
		expect(deck.visible([])).toEqual(choices);
	});
});
