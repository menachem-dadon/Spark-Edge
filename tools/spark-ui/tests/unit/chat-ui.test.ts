// The helpers of the chat screen: the groups of the list, the search marks, files before sending, the answers to
// come back to after a reload, and the conversations in the command palette.
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetAnswer, pendingAnswers, rememberAnswer } from '$lib/features/chat/engine';
import { pasteAsFile } from '$lib/features/chat/file-names';
import { kindOf, looksLikeText, MAX_FILE_BYTES, prepareFile, problemOf, scaledSize } from '$lib/features/chat/files';
import { groupList, groupOf, highlight, whenLabel } from '$lib/features/chat/groups';
import { blobOf } from '$lib/features/chat/import';
import type { ConversationSummary } from '$lib/features/chat/types';
import { buildCommands, type CommandContext } from '$lib/features/shell/commands';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Noon, so an hour back or ahead stays on the same day in every time zone.
const now = new Date(2026, 11, 10, 12, 0, 0).getTime();

function summary(id: string, updated_at: number, pinned = false): ConversationSummary {
	return { id, name: id, created_at: updated_at, updated_at, pinned, model: '', messages: 2, revision: 1 };
}

describe('the groups of the list', () => {
	it('puts each conversation in its group', () => {
		expect(groupOf(summary('a', now - HOUR), now)).toBe('today');
		expect(groupOf(summary('a', now - DAY), now)).toBe('yesterday');
		expect(groupOf(summary('a', now - 4 * DAY), now)).toBe('week');
		expect(groupOf(summary('a', now - 30 * DAY), now)).toBe('older');
		expect(groupOf(summary('a', now - 30 * DAY, true), now)).toBe('pinned');
	});

	it('keeps the order of the groups, newest first in each, without empty groups', () => {
		const groups = groupList([summary('old', now - 30 * DAY), summary('first', now - 2 * HOUR), summary('second', now - HOUR), summary('pin', now - 9 * DAY, true)], now);
		expect(groups.map((entry) => [entry.group, entry.items.map((item) => item.id)])).toEqual([
			['pinned', ['pin']],
			['today', ['second', 'first']],
			['older', ['old']]
		]);
	});

	it('shows a short time', () => {
		const words = { now: 'now', yesterday: 'yesterday' };
		expect(whenLabel(now - 5000, now, 'en', words)).toBe('now');
		expect(whenLabel(now - 2 * HOUR, now, 'he', words)).toBe('10:00');
		expect(whenLabel(now - DAY, now, 'en', words)).toBe('yesterday');
		expect(whenLabel(now - 30 * DAY, now, 'he', words)).toBe('10.11');
	});

	it('marks every match of the search, in any letter case', () => {
		expect(highlight('Qwen and qwen', 'QWEN')).toEqual([
			{ text: 'Qwen', hit: true },
			{ text: ' and ', hit: false },
			{ text: 'qwen', hit: true }
		]);
		expect(highlight('nothing', 'x')).toEqual([{ text: 'nothing', hit: false }]);
		expect(highlight('all', ' ')).toEqual([{ text: 'all', hit: false }]);
	});
});

describe('files before sending', () => {
	const all = { vision: true, audio: true, video: true };
	const none = { vision: false, audio: false, video: false };

	it('knows the kind of a file by its type, then by its name', () => {
		expect(kindOf({ name: 'a.png', type: 'image/png' })).toBe('image');
		expect(kindOf({ name: 'a.svg', type: 'image/svg+xml' })).toBe('text');
		expect(kindOf({ name: 'a.pdf', type: '' })).toBe('pdf');
		expect(kindOf({ name: 'main.rs', type: '' })).toBe('text');
		expect(kindOf({ name: 'a.bin', type: 'application/octet-stream' })).toBe('unknown');
	});

	it('says why a file cannot be attached', () => {
		const png = { name: 'a.png', type: 'image/png', size: 10 };
		expect(problemOf(png, 'image', all)).toBeNull();
		expect(problemOf(png, 'image', none)).toBe('vision');
		expect(problemOf({ ...png, size: 0 }, 'image', all)).toBe('empty');
		expect(problemOf({ ...png, size: MAX_FILE_BYTES + 1 }, 'image', all)).toBe('tooLarge');
		expect(problemOf({ name: 'a.mp3', type: 'audio/mpeg', size: 10 }, 'audio', none)).toBe('audio');
	});

	it('reads an unknown file as text only when it has no zero bytes', async () => {
		expect(await looksLikeText(new Blob(['plain words']))).toBe(true);
		expect(await looksLikeText(new Blob([new Uint8Array([1, 0, 2])]))).toBe(false);
	});

	it('attaches a text file with its contents, and refuses a binary one', async () => {
		const settings = { maxImageMegapixels: 0, pdfAsImage: false, pdfDpi: 108 };
		const upload = async () => ({ id: 'x' });
		expect(await prepareFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }), settings, none, upload)).toMatchObject({ attachment: { type: 'text', name: 'notes.txt', text: 'hello' } });
		expect(await prepareFile(new File([new Uint8Array([0, 1, 2])], 'a.bin'), settings, none, upload)).toEqual({ problem: 'unreadable', name: 'a.bin' });
	});

	it('makes a large picture smaller and keeps its shape', () => {
		expect(scaledSize(4000, 3000, 0)).toEqual({ width: 4000, height: 3000 });
		expect(scaledSize(1000, 900, 1)).toEqual({ width: 1000, height: 900 });
		const small = scaledSize(4000, 3000, 2);
		expect(small.width * small.height).toBeLessThanOrEqual(2_010_000);
		expect(small.width / small.height).toBeCloseTo(4 / 3, 2);
	});

	it('turns a long paste into a file, when the setting is on', () => {
		expect(pasteAsFile('x'.repeat(11), 10, 'a.txt')?.name).toBe('a.txt');
		expect(pasteAsFile('x'.repeat(10), 10, 'a.txt')).toBeNull();
		expect(pasteAsFile('x'.repeat(5000), 0, 'a.txt')).toBeNull();
	});

	it('reads a data URL of the old UI without the network', async () => {
		const blob = blobOf('data:text/plain;base64,' + btoa('hello'));
		expect(blob.type).toBe('text/plain');
		expect(await blob.text()).toBe('hello');
		expect(await blobOf('data:text/plain,a%20b').text()).toBe('a b');
	});
});

describe('answers to come back to after a reload', () => {
	beforeEach(() => localStorage.clear());

	it('keeps one for each conversation, and forgets it at the end', () => {
		rememberAnswer({ conversation: 'c1', message: 'm1', model: 'a', started: 1 });
		rememberAnswer({ conversation: 'c1', message: 'm2', model: 'a', started: 2 });
		rememberAnswer({ conversation: 'c2', message: 'm3', model: 'a', started: 3 });
		expect(pendingAnswers().map((item) => item.message)).toEqual(['m2', 'm3']);
		forgetAnswer('c1');
		expect(pendingAnswers().map((item) => item.conversation)).toEqual(['c2']);
	});

	it('survives a damaged store and a window without one', () => {
		localStorage.setItem('spark-ui.pending-answers', '{broken');
		expect(pendingAnswers()).toEqual([]);
		expect(pendingAnswers(undefined)).toEqual([]);
	});
});

describe('the conversations in the command palette', () => {
	it('lists the pinned ones first, then the recent ones, up to eight', () => {
		const went: string[] = [];
		const context = {
			t: (key: string) => key,
			level: 'basic',
			library: [],
			runtime: [],
			apiUrl: '',
			conversations: [...Array.from({ length: 9 }, (_, index) => ({ id: `c${index}`, name: index === 0 ? '' : `name ${index}` })), { id: 'pin', name: 'pinned', pinned: true }],
			go: (href: string) => went.push(href)
		} as unknown as CommandContext;
		const list = buildCommands(context).filter((command) => command.group === 'conversations');
		expect(list).toHaveLength(8);
		expect(list[0]).toMatchObject({ id: 'conv.pin', icon: 'pin' });
		expect(list[1]?.label).toBe('chat.untitled');
		list[0]?.run();
		expect(went).toEqual(['#/chat/pin']);
	});
});
