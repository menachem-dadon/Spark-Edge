// The user puts the pinned conversations in an order of their own: with the pointer, from the menu of a row or with the keys.
import { useToast } from '$lib/design-system/toast.svelte';
import { usePreferences } from '$lib/state/preferences.svelte';
import { useI18n } from '$lib/state/ui-scope';
import { useChat } from './chat.svelte';
import { groupList } from './groups';

export interface PinnedOrder {
	// The ids of the pinned conversations, as they stand in the list.
	ids(): string[];
	// Whether there is a place to go to: -1 is up and 1 is down.
	canMove(id: string, by: -1 | 1): boolean;
	move(from: number, to: number): void;
	moveBy(id: string, by: -1 | 1): void;
}

// Call it while a component starts.
export function usePinnedOrder(): PinnedOrder {
	const chat = useChat();
	const prefs = usePreferences();
	const toast = useToast();
	const i18n = useI18n();
	const ids = () => (groupList(chat.list.filter((item) => item.pinned), Date.now(), prefs.pinnedOrder)[0]?.items ?? []).map((item) => item.id);
	const canMove = (id: string, by: -1 | 1) => {
		const all = ids();
		const at = all.indexOf(id);
		return at >= 0 && at + by >= 0 && at + by < all.length;
	};
	function move(from: number, to: number) {
		const all = ids();
		const [id] = all.splice(from, 1);
		if (id === undefined) return;
		all.splice(to, 0, id);
		void prefs.setPinnedOrder(all);
		const name = chat.list.find((item) => item.id === id)?.name || i18n.t('chat.untitled');
		toast.say(i18n.t('chat.pinnedMoved', { name, place: to + 1, count: all.length }));
	}
	return {
		ids,
		canMove,
		move,
		moveBy(id, by) {
			const at = ids().indexOf(id);
			if (canMove(id, by)) move(at, at + by);
		}
	};
}
