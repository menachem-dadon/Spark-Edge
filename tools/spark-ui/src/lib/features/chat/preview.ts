// HTML or SVG that a model wrote, shown as a page in a closed frame (static/preview.html). The scripts and styles of the page
// run, but the frame has no origin ("allow-scripts" without "allow-same-origin"), so the page cannot read the app, its
// storage or the manager. The manager serves the frame with a policy of its own (http-facade.cpp): no network at all, or,
// after the user allows it for one preview, files from https sites only. The frame also asks for that policy (the csp
// attribute), so the page cannot leave for another site that does not keep it.
import { base } from '$app/paths';

// The same policies as the manager sends, without "sandbox" and "frame-ancestors" (they are not part of the request).
const OFFLINE = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const ONLINE = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none'; base-uri 'none'";

export function previewPolicy(online: boolean): string {
	return online ? ONLINE : OFFLINE;
}

export interface PreviewOptions {
	online: boolean;
	title: string;
	// The height of the page, as the page reports it.
	onHeight?: (height: number) => void;
	// The page tried to load something from the internet, and the policy stopped it.
	onBlocked?: () => void;
	// Esc inside the page, which the page itself did not use.
	onEscape?: () => void;
}

interface Entry {
	frame: HTMLIFrameElement;
	code: string;
	options: PreviewOptions;
	sent: boolean;
	seen: boolean;
}

const entries = new Set<Entry>();
let listening = false;

function receive(event: MessageEvent) {
	for (const entry of entries) {
		// A frame that left the page is forgotten.
		if (entry.seen && !entry.frame.isConnected) {
			entries.delete(entry);
			continue;
		}
		if (entry.frame.isConnected) entry.seen = true;
		if (event.source === null || event.source !== entry.frame.contentWindow) continue;
		const data: unknown = event.data;
		if (!data || typeof data !== 'object') return;
		const message = data as { type?: unknown; height?: unknown };
		// The page itself can send these messages too: they only resize the frame, offer the network button or close the view.
		if (message.type === 'spark-preview-ready' && !entry.sent) {
			entry.sent = true;
			entry.frame.contentWindow?.postMessage({ html: entry.code }, '*');
		} else if (message.type === 'spark-preview-height' && typeof message.height === 'number' && Number.isFinite(message.height)) {
			entry.options.onHeight?.(message.height);
		} else if (message.type === 'spark-preview-blocked') {
			entry.options.onBlocked?.();
		} else if (message.type === 'spark-preview-escape') {
			entry.options.onEscape?.();
		}
		return;
	}
}

// A frame that shows the code as a page. Removing the frame ends the page.
export function createPreview(code: string, options: PreviewOptions): HTMLIFrameElement {
	if (!listening) {
		addEventListener('message', receive);
		listening = true;
	}
	const frame = document.createElement('iframe');
	frame.className = 'html-preview';
	frame.setAttribute('sandbox', 'allow-scripts');
	frame.setAttribute('csp', previewPolicy(options.online));
	frame.setAttribute('referrerpolicy', 'no-referrer');
	frame.title = options.title;
	frame.src = `${base}/preview.html${options.online ? '?net=1' : ''}`;
	entries.add({ frame, code, options, sent: false, seen: false });
	return frame;
}

// Forgets a frame at once, without waiting for the next message.
export function removePreview(frame: HTMLIFrameElement): void {
	for (const entry of entries) if (entry.frame === frame) entries.delete(entry);
	frame.remove();
}
