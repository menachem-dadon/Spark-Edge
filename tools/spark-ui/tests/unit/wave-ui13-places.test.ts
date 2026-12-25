// Wave UI-13, part 5: the prompt library and the recycle bin are screens. Which address opens them, and where their arrow goes.
import { describe, expect, it } from 'vitest';
import { chatPlaces, placeOf, wayBack } from '$lib/features/chat/places';

const conversation = (id: string) => ({ id }) as never;
const chat = (current: string | null, list: string[], listLoaded = true) => ({ current: current ? conversation(current) : null, list: list.map(conversation), listLoaded });

describe('the screens beside the conversations', () => {
	it('open only at their own addresses', () => {
		expect(placeOf('/chat/prompts')).toBe('prompts');
		expect(placeOf('/chat/bin')).toBe('bin');
		for (const route of ['/chat', '/chat/[id]', '/chat/project/[id]', '/models', '', null, undefined]) expect(placeOf(route)).toBeNull();
		for (const [place, { href }] of Object.entries(chatPlaces)) expect(placeOf(href.slice(1))).toBe(place);
	});

	it('go back to the address they were opened from', () => {
		expect(wayBack('#/chat/a', chat('a', ['a', 'b']))).toBe('#/chat/a');
		expect(wayBack('#/settings/privacy', chat('a', ['a']))).toBe('#/settings/privacy');
		expect(wayBack('#/chat/project/p1', chat(null, []))).toBe('#/chat/project/p1');
		expect(wayBack('#/chat', chat(null, ['a']))).toBe('#/chat');
	});

	it('do not go back to a conversation that is gone, but wait for the list before they say so', () => {
		expect(wayBack('#/chat/a', chat(null, ['b']))).toBe('#/chat');
		expect(wayBack('#/chat/a', chat(null, [], false))).toBe('#/chat/a');
	});

	it('with no address go to the open conversation, or to a new one', () => {
		expect(wayBack('', chat('a', ['a']))).toBe('#/chat/a');
		expect(wayBack('', chat(null, ['a']))).toBe('#/chat');
	});
});
