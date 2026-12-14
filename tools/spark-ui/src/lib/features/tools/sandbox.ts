// Runs code that a model wrote in a closed box: a frame without an origin, with no network, files or page access
// (static/sandbox.html), and a worker inside it. Each run gets a new frame, and removing the frame ends the code.
import { base } from '$app/paths';

export const RUN_TIMEOUT_MS = 10_000;
export const RUN_TIMEOUT_MAX_MS = 30_000;
const MAX_OUTPUT = 8192;

export interface MathRequest {
	expression?: string;
	equations?: string[];
	variables?: string[];
}

export interface RunRequest {
	code?: string;
	math?: MathRequest;
	// Puts the symbolic math library (nerdamer) beside the code.
	library: boolean;
	timeout?: number;
}

export interface RunResult {
	text: string;
	error: boolean;
}

interface Reply {
	logs?: unknown;
	result?: unknown;
	error?: unknown;
}

let library: Promise<string> | null = null;

function loadLibrary(): Promise<string> {
	library ??= fetch(`${base}/nerdamer.js`).then((response) => {
		if (!response.ok) throw new Error(`nerdamer.js: ${response.status}`);
		return response.text();
	});
	library.catch(() => (library = null));
	return library;
}

// The text the model gets: what the code printed, then its result or its error.
export function formatReply(reply: Reply): RunResult {
	const lines = Array.isArray(reply.logs) ? reply.logs.map(String) : [];
	const failed = reply.error !== null && reply.error !== undefined;
	if (failed) lines.push(`Error: ${String(reply.error)}`);
	else if (reply.result !== null && reply.result !== undefined) lines.push(String(reply.result));
	let text = lines.join('\n') || '(no output)';
	if (text.length > MAX_OUTPUT) text = `${text.slice(0, MAX_OUTPUT)}\n[The rest of the output was cut.]`;
	return { text, error: failed };
}

export async function runInSandbox(request: RunRequest, signal?: AbortSignal): Promise<RunResult> {
	const source = request.library ? await loadLibrary() : '';
	signal?.throwIfAborted();
	const timeout = Math.min(RUN_TIMEOUT_MAX_MS, Math.max(100, request.timeout ?? RUN_TIMEOUT_MS));
	return new Promise((resolve, reject) => {
		const frame = document.createElement('iframe');
		frame.setAttribute('sandbox', 'allow-scripts');
		frame.setAttribute('aria-hidden', 'true');
		frame.hidden = true;
		frame.src = `${base}/sandbox.html`;
		const end = () => {
			clearTimeout(timer);
			removeEventListener('message', receive);
			signal?.removeEventListener('abort', stop);
			frame.remove();
		};
		const receive = (event: MessageEvent) => {
			if (event.source !== frame.contentWindow) return;
			end();
			resolve(formatReply((event.data ?? {}) as Reply));
		};
		const stop = () => {
			end();
			reject(new DOMException('The tool was stopped.', 'AbortError'));
		};
		const timer = setTimeout(() => {
			end();
			resolve({ text: `Error: the code did not finish in ${timeout / 1000} seconds.`, error: true });
		}, timeout);
		addEventListener('message', receive);
		signal?.addEventListener('abort', stop);
		frame.onload = () => frame.contentWindow?.postMessage({ code: request.code, math: request.math, library: source }, '*');
		document.body.append(frame);
	});
}
