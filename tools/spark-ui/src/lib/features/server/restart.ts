// Restarting the server from any screen. A new port moves the window to the new address.
import { api, ApiError } from '$lib/api/client';
import { describeError, errorText } from '$lib/api/errors';
import type { Locale, MessageKey, Params } from '$lib/i18n';

type Translate = (key: MessageKey, params?: Params) => string;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface RestartResult {
	text: string;
	failed: boolean;
	// The server restarted, and the window stays where it is.
	restarted: boolean;
}

// After the answer, Spark Edge stops on the old port and starts on the new one, so the window waits until the old one is silent.
async function follow(port: number, goTo: (url: string) => void): Promise<void> {
	for (let attempt = 0; attempt < 50; attempt++) {
		try {
			await fetch('/api/status');
		} catch {
			break;
		}
		await wait(200);
	}
	await wait(500);
	goTo(`http://${location.hostname}:${port}${location.pathname}${location.hash}`);
}

export async function restartServer(t: Translate, locale: Locale, port: number, goTo: (url: string) => void = (url) => location.assign(url)): Promise<RestartResult> {
	try {
		const result = await api.restartServer();
		if (result.manager_port && location.port && result.manager_port !== Number(location.port)) {
			void follow(result.manager_port, goTo);
			return { text: t('server.moving', { port: String(result.manager_port) }), failed: false, restarted: false };
		}
		return { text: t('cmd.restarted'), failed: false, restarted: true };
	} catch (error) {
		// 409: the user canceled the wait for the running requests, another stop waits already, or the new port is not free.
		const code = error instanceof ApiError && error.status === 409 ? error.code : undefined;
		if (code === 'cancelled') return { text: t('server.cancelled'), failed: false, restarted: false };
		const text = code === 'port-in-use' ? t('server.portInUse', { port: String(port) }) : code === 'already-stopping' ? t('server.alreadyStopping') : errorText(describeError(error, locale));
		return { text, failed: true, restarted: false };
	}
}
