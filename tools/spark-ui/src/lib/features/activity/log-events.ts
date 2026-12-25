// The words of the event log: which part of Spark Edge wrote an event, and what happened.
import type { LogEvent } from '$lib/api/types';
import type { MessageKey } from '$lib/i18n';

export const components = ['engine', 'model', 'gateway', 'conversations', 'settings', 'tools', 'voice', 'manager', 'http'] as const;

export function componentKey(name: string): MessageKey | null {
	return (components as readonly string[]).includes(name) ? (`logs.part.${name}` as MessageKey) : null;
}

// Events with a sentence of their own. The others show only what the log says.
const known = [
	'engine.started',
	'engine.crashed',
	'engine.hung',
	'engine.restarted',
	'engine.draining',
	'engine.start_failed',
	'model.crashed',
	'model.load_failed',
	'model.restored',
	'model.swapped',
	'request.received',
	'request.completed',
	'request.failed',
	'request.stopped',
	'request.refused',
	'request.waiting',
	'request.waited',
	'settings.changed',
	'settings.imported',
	'settings.reset',
	'backup.done',
	'backup.failed',
	'manager.started'
] as const;

export function eventKey(name: string): MessageKey | null {
	return (known as readonly string[]).includes(name) ? (`logs.event.${name}` as MessageKey) : null;
}

const shownElsewhere = new Set(['ts', 'lvl', 'cmp', 'evt', 'msg', 'rid', 'model']);

// The other fields, as the log has them: "exit_code: 1".
export function detailsOf(event: LogEvent): string[] {
	return Object.entries(event)
		.filter(([key, value]) => !shownElsewhere.has(key) && value !== '' && value !== null)
		.map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
}
