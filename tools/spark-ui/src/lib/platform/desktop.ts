// Bridge to the Spark Edge desktop window (WebView2). In a normal browser every call does nothing.

interface DesktopGlobals {
	sparkEdgeNative?: boolean;
	sparkEdgeFrame?: boolean;
	chrome?: { webview?: { postMessage(message: string): void } };
}

function globals(): DesktopGlobals | undefined {
	return typeof window === 'undefined' ? undefined : (window as unknown as DesktopGlobals);
}

export type WindowCommand =
	| 'window:minimize'
	| 'window:toggle-maximize'
	| 'window:close'
	// Where the maximize button is, in pixels of the screen: left, top, right, bottom. The window lays a part of its own over it, so
	// Windows opens its window layouts there.
	| `window:maximize-at:${string}`
	// Where the page draws the mark of the program, the same way. The mark of the start goes there.
	| `window:mark-at:${string}`
	// The first picture is ready, so the page takes the place of the mark that the window shows until then.
	| 'window:drawn'
	// The page is on the screen, under the cover of the start. The window takes it away when its mark has drawn itself.
	| 'window:shown'
	| 'window:backdrop:mica'
	| 'window:backdrop:none'
	| 'window:theme:light'
	| 'window:theme:dark'
	// Only the small window of a quick question listens to these: whether it stays open when another program gets the focus,
	// its end, and a screen that opens in the main window.
	| 'quick:keep:on'
	| 'quick:keep:off'
	| 'quick:end'
	| `quick:open:#/${string}`;

export const desktop = {
	// The page runs in a window of Spark Edge and not in a browser.
	get native(): boolean {
		return globals()?.sparkEdgeNative === true;
	},
	// The window draws no frame of its own, so the page must draw the caption buttons.
	get framed(): boolean {
		return globals()?.sparkEdgeFrame === true;
	},
	send(command: WindowCommand): void {
		globals()?.chrome?.webview?.postMessage(command);
	}
};
