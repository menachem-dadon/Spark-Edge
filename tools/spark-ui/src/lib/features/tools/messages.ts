// What to say about a server or a request that failed, from the reason codes of the manager (mcp-hub.h).
import { ApiError } from '$lib/api/client';
import type { MessageKey } from '$lib/i18n';
import { ownTool } from './catalog';
import type { ToolEntry } from './types';

const why: Record<string, MessageKey> = {
	missing: 'tools.why.missing',
	start: 'tools.why.start',
	ended: 'tools.why.ended',
	refused: 'tools.why.refused',
	name: 'tools.why.name',
	certificate: 'tools.why.certificate',
	network: 'tools.why.network',
	auth: 'tools.why.auth',
	http: 'tools.why.http',
	timeout: 'tools.why.timeout',
	cancelled: 'tools.why.cancelled',
	session: 'tools.why.session',
	protocol: 'tools.why.protocol',
	remote: 'tools.why.remote',
	closed: 'tools.why.closed'
};

const bad: Record<string, MessageKey> = {
	name: 'tools.bad.name',
	command: 'tools.bad.command',
	url: 'tools.bad.url',
	header: 'tools.bad.header',
	variable: 'tools.bad.variable',
	values: 'tools.bad.values',
	too_many: 'tools.bad.too_many',
	exists: 'tools.bad.exists',
	missing_server: 'tools.bad.missing_server'
};

// Why a server does not answer.
export function whyKey(reason: string | undefined): MessageKey {
	return (reason ? why[reason] : undefined) ?? 'tools.why.other';
}

// What is wrong with a request, or null when only the text of the manager can tell.
export function problemKey(reason: string | undefined): MessageKey | null {
	return (reason ? (bad[reason] ?? why[reason]) : undefined) ?? null;
}

export function problemText(error: unknown, t: (key: MessageKey) => string): string {
	const key = error instanceof ApiError ? problemKey(error.reason) : null;
	if (key) return t(key);
	return error instanceof Error ? error.message : String(error);
}

// The name of a tool in the interface: the tools of Spark Edge have a text of their own ("read a file"), and the others
// have the title their server gave. did: the tool finished.
export function callLabel(tool: { name: string; source?: ToolEntry['source']; title?: string }, did: boolean, t: (key: MessageKey) => string): string {
	if (ownTool(tool.name, tool.source)) return t(`tool.${did ? 'did.' : ''}${tool.name}` as MessageKey);
	return tool.title || t('call.other');
}
