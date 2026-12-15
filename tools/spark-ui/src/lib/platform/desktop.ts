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
	| 'window:backdrop:mica'
	| 'window:backdrop:none'
	| 'window:theme:light'
	| 'window:theme:dark';

export const desktop = {
	// The window draws no frame of its own, so the page must draw the caption buttons.
	get framed(): boolean {
		return globals()?.sparkEdgeFrame === true;
	},
	send(command: WindowCommand): void {
		globals()?.chrome?.webview?.postMessage(command);
	}
};
