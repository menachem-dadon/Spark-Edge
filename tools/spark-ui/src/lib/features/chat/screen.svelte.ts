// The chat screen, once its code is here. The layout of the window draws it, so it lives on behind the other screens, and its code
// still comes only with the address of the chat.
import type ChatScreen from './ChatScreen.svelte';

class Screen {
	drawn = $state.raw<typeof ChatScreen | null>(null);
}

export const chatScreen = new Screen();
