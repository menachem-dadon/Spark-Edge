// The main areas of the app: the navigation rail, the titles and the routes.
import type { IconName } from '$lib/design-system/icons';
import type { MessageKey } from '$lib/i18n';
import { levelAtLeast, type Level } from '$lib/state/preferences.svelte';

export type AreaId = 'chat' | 'models' | 'agents' | 'tools' | 'server' | 'activity' | 'settings';

export interface Area {
	id: AreaId;
	href: `#/${string}`;
	icon: IconName;
	// The short name in the rail and the full name in the title of the page.
	label: MessageKey;
	title: MessageKey;
	// The lowest detail level that shows the area.
	min: Level;
	// The wave of the new UI that builds the screen.
	wave: string;
}

export const areas: readonly Area[] = [
	{ id: 'chat', href: '#/chat', icon: 'chat', label: 'nav.chat', title: 'screen.chat', min: 'basic', wave: 'UI-4' },
	{ id: 'models', href: '#/models', icon: 'models', label: 'nav.models', title: 'screen.models', min: 'basic', wave: 'UI-3' },
	{ id: 'agents', href: '#/agents', icon: 'agents', label: 'nav.agents', title: 'screen.agents', min: 'basic', wave: 'UI-6' },
	{ id: 'tools', href: '#/tools', icon: 'plug', label: 'nav.tools', title: 'screen.tools', min: 'advanced', wave: 'UI-5' },
	{ id: 'server', href: '#/server', icon: 'server', label: 'nav.server', title: 'screen.server', min: 'advanced', wave: 'UI-6' },
	{ id: 'activity', href: '#/activity', icon: 'activity', label: 'nav.activity', title: 'screen.activity', min: 'advanced', wave: 'UI-6' },
	{ id: 'settings', href: '#/settings', icon: 'settings', label: 'nav.settings', title: 'screen.settings', min: 'basic', wave: 'UI-7' }
];

export function area(id: AreaId): Area {
	const found = areas.find((item) => item.id === id);
	if (!found) throw new Error(`Unknown area ${id}`);
	return found;
}

// The areas the rail shows at this level, in rail order. Alt+1 to Alt+7 follow this order.
export function visibleAreas(level: Level): Area[] {
	return areas.filter((item) => levelAtLeast(level, item.min));
}

// The area of a SvelteKit route id, such as "/models/[[id]]". The discover page belongs to the models area.
export function areaOfRoute(routeId: string | null | undefined): AreaId | null {
	const first = routeId?.split('/')[1] ?? '';
	if (first === 'discover') return 'models';
	return areas.some((item) => item.id === first) ? (first as AreaId) : null;
}
