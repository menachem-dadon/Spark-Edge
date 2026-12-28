// Wave UI-16: what the moving parts are built on. How they look and move is in tests/e2e/wave-ui16*.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '$lib/api/client';
import { layerOpen } from '$lib/design-system/frame';
import { groupList } from '$lib/features/chat/groups';
import { LIST, panelWidths, SETTINGS, sideWidths } from '$lib/features/chat/panel-size';
import type { ConversationSummary } from '$lib/features/chat/types';
import { Preferences } from '$lib/state/preferences.svelte';

const now = new Date(2026, 11, 10, 12, 0, 0).getTime();
const summary = (id: string, updated_at: number, pinned = false): ConversationSummary => ({ id, name: id, created_at: updated_at, updated_at, pinned, model: '', messages: 2, revision: 1 });

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe('the order of the pinned conversations', () => {
	const items = [summary('a', now - 3000, true), summary('b', now - 2000, true), summary('c', now - 1000, true), summary('free', now)];
	const pinned = (order?: readonly string[]) => groupList(items, now, order)[0]!.items.map((item) => item.id);

	it('is the newest first until the user changes it', () => expect(pinned()).toEqual(['c', 'b', 'a']));
	it('is the one that the user gave', () => expect(pinned(['a', 'c', 'b'])).toEqual(['a', 'c', 'b']));
	it('puts a conversation that was pinned later at the top', () => expect(pinned(['a', 'b'])).toEqual(['c', 'a', 'b']));
	it('does not touch the conversations that are not pinned, and skips one that is gone', () => {
		const groups = groupList([...items, summary('older', now - 1)], now, ['older', 'gone', 'a', 'b', 'c']);
		expect(groups[0]!.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
		expect(groups[1]!.items.map((item) => item.id)).toEqual(['free', 'older']);
	});

	it('is kept in the manager and in the browser, and forgets a conversation that is not pinned any more', () => {
		const set = vi.spyOn(api, 'setUiPreferences').mockImplementation(async (values) => ({ revision: 2, values }));
		const prefs = new Preferences(localStorage);
		prefs.applyUi({ revision: 1, values: { pinnedOrder: ['a', 7, 'b'] } });
		expect(prefs.pinnedOrder).toEqual(['a', 'b']);
		expect(new Preferences(localStorage).pinnedOrder).toEqual(['a', 'b']);
		prefs.forgetPinned('x');
		expect(set).not.toHaveBeenCalled();
		prefs.forgetPinned('a');
		expect(set).toHaveBeenCalledWith({ pinnedOrder: ['b'] });
	});
});

describe('the width of the side panels', () => {
	const both = { list: true, settings: true };

	it('is the one of the program until the user drags an edge, in every window', () => {
		for (const room of [0, 640, 1100, 1800]) expect(panelWidths(room, both, { list: null, settings: null })).toMatchObject({ list: LIST.normal, settings: SETTINGS.normal });
	});

	it('stays between its limits', () => {
		expect(panelWidths(2400, both, { list: 9000, settings: 1 })).toMatchObject({ list: LIST.max, settings: SETTINGS.min });
		expect(panelWidths(2400, both, { list: 1, settings: 9000 })).toMatchObject({ list: LIST.min, settings: SETTINGS.max });
	});

	it('leaves the conversation at least 480 pixels', () => {
		const wide = panelWidths(1300, both, { list: 440, settings: 480 });
		expect(1300 - wide.list - wide.settings).toBe(480);
		// The settings give back first.
		expect(wide).toMatchObject({ settings: 380, list: 440 });
		expect(panelWidths(1300, both, { list: null, settings: null })).toMatchObject({ listMax: 440, settingsMax: 480 });
		expect(panelWidths(1150, both, { list: null, settings: null })).toMatchObject({ listMax: 358, settingsMax: 398 });
	});

	it('comes back when the window has room again, and does not count a closed panel', () => {
		expect(panelWidths(1300, { list: true, settings: false }, { list: 440, settings: 480 })).toMatchObject({ list: 440, settings: 480 });
	});

	it('of an artifact is a part of the room, and the conversation beside it keeps 400 pixels', () => {
		expect(sideWidths(1000, 0.5, null)).toMatchObject({ width: 500, normal: 500, max: 600 });
		expect(sideWidths(1000, 0.5, 0.9)?.width).toBe(600);
		expect(sideWidths(1000, 0.5, 0.1)?.width).toBe(320);
		expect(sideWidths(700, 0.5, 0.5)).toBeNull();
	});

	it('is kept, and a value that makes no sense is the one of the program', () => {
		const prefs = new Preferences(localStorage);
		prefs.applyUi({ revision: 1, values: { listWidth: 300, inspectorWidth: 'wide', sideShare: -1 } });
		expect([prefs.listWidth, prefs.inspectorWidth, prefs.sideShare]).toEqual([300, null, null]);
		expect(new Preferences(localStorage).listWidth).toBe(300);
		prefs.applyUi({ revision: 2, values: {} });
		expect(prefs.listWidth).toBeNull();
	});
});

describe('a window that closes', () => {
	it('does not count as open while it fades', () => {
		document.body.innerHTML = '<div role="dialog" data-state="closed"><b class="x"></b></div>';
		expect(layerOpen('[role="dialog"]')).toBe(false);
		document.body.innerHTML += '<div role="dialog" data-state="open"></div>';
		expect(layerOpen('[role="dialog"]')).toBe(true);
	});
});
