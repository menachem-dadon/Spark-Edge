// Every screen of the app, with the lowest level that shows it and what marks it as ready. The accessibility,
// direction and zoom tests of wave UI-8 walk this list, so a new screen is added here once and checked everywhere.
import { expect, type Locator, type Page } from '@playwright/test';
import { levelAtLeast } from '../../src/lib/state/preferences.svelte';
import { go, type Level } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export interface Screen {
	name: string;
	// The address after "#/". {conversation} is the conversation that seedScreens stored.
	route: string;
	min: Level;
	// Shown when the screen is ready.
	ready: (page: Page) => Locator;
}

export const screens: readonly Screen[] = [
	{ name: 'new chat', route: 'chat', min: 'basic', ready: (page) => page.locator('.new-chat') },
	{ name: 'conversation', route: 'chat/{conversation}', min: 'basic', ready: (page) => page.locator('.msg-ai .md p').first() },
	{ name: 'prompts', route: 'chat/prompts', min: 'basic', ready: (page) => page.locator('.page [data-prompt]').first() },
	{ name: 'recycle bin', route: 'chat/bin', min: 'basic', ready: (page) => page.locator('.page [data-restore]').first() },
	{ name: 'library', route: 'models', min: 'basic', ready: (page) => page.locator('#models-panel [data-model]').first() },
	{ name: 'model page', route: 'models/qwen3-30b-a3b', min: 'basic', ready: (page) => page.locator('.mhead h1') },
	{ name: 'discover', route: 'discover', min: 'basic', ready: (page) => page.locator('#models-tab-discover[aria-selected="true"]') },
	{ name: 'downloads', route: 'discover/downloads', min: 'basic', ready: (page) => page.locator('#models-tab-downloads[aria-selected="true"]') },
	{ name: 'agents', route: 'agents', min: 'basic', ready: (page) => page.locator('#agents-panel[data-tab="all"]') },
	{ name: 'saved agents', route: 'agents/saved', min: 'basic', ready: (page) => page.locator('#agents-panel[data-tab="saved"]') },
	{ name: 'mcp servers', route: 'tools/servers', min: 'advanced', ready: (page) => page.locator('#tools-panel[data-tab="servers"]') },
	{ name: 'built-in tools', route: 'tools/builtin', min: 'advanced', ready: (page) => page.locator('#tools-panel[data-tab="builtin"]') },
	{ name: 'tool behavior', route: 'tools/behavior', min: 'advanced', ready: (page) => page.locator('#tools-panel[data-tab="behavior"]') },
	// The title is not enough: the screen before it has one too, and the server screen would still be on its way in.
	{ name: 'server', route: 'server', min: 'advanced', ready: (page) => page.locator('.hero-status') },
	{ name: 'engine activity', route: 'activity', min: 'advanced', ready: (page) => page.locator('#activity-tab-engine[aria-selected="true"]') },
	{ name: 'requests', route: 'activity/requests', min: 'advanced', ready: (page) => page.locator('#activity-tab-requests[aria-selected="true"]') },
	{ name: 'logs', route: 'activity/logs', min: 'advanced', ready: (page) => page.locator('#activity-tab-logs[aria-selected="true"]') },
	...['general', 'appearance', 'chat', 'voice', 'storage', 'engine', 'privacy', 'keys', 'about'].map(
		(panel): Screen => ({ name: `settings ${panel}`, route: `settings/${panel}`, min: 'basic', ready: (page) => page.locator(`[data-panel="${panel}"]`) })
	),
	{ name: 'gallery', route: 'gallery', min: 'developer', ready: (page) => page.locator('[data-frame]').first() }
];

export function screensAt(level: Level): Screen[] {
	return screens.filter((screen) => levelAtLeast(level, screen.min));
}

// Qwen3 is loaded and writing: the strip, the activity charts and the expert hive all have something to show.
export function busyEngine() {
	return {
		models: {
			data: [
				{ id: 'qwen3-30b-a3b', status: { value: 'loaded' }, sparkmoe: { favorite: true, is_default: true, last_loaded: true } },
				{ id: 'gemma-3-12b', status: { value: 'unloaded' } }
			],
			stale: false
		},
		metrics: {
			models: {
				'qwen3-30b-a3b': {
					generating: true,
					tokens_per_second: 3.1,
					prompt_tokens_per_second: 40,
					drive_bytes_per_second: 182 * MB,
					engine: true,
					paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 900, bytes_read: 1 }
				}
			},
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	};
}

// A stored conversation with a question and an answer with code, a table and a list. Another one waits in the recycle bin.
export async function seedConversation(page: Page, name = 'Plan for the week'): Promise<string> {
	const now = Date.now();
	const user = { id: 'u1', parent: null, children: ['a1'], role: 'user', content: 'How do I list files in PowerShell?', created_at: now };
	const answer = {
		id: 'a1',
		parent: 'u1',
		children: [],
		role: 'assistant',
		content: 'Use `Get-ChildItem`:\n\n```powershell\nGet-ChildItem -Recurse -Filter *.gguf\n```\n\n| Flag | What it does |\n| --- | --- |\n| -Recurse | goes into folders |\n\n- short\n- clear',
		model: 'qwen3-30b-a3b',
		created_at: now,
		finish: 'stop',
		timings: { predicted_n: 20, predicted_per_second: 3.1, prompt_n: 30, cache_n: 10 }
	};
	const store = async (title: string) => {
		const response = await page.request.post('/api/conversations', { data: { name: title, model: 'qwen3-30b-a3b', settings: {}, messages: [user, answer], current: 'a1' } });
		return ((await response.json()) as { id: string }).id;
	};
	await page.request.delete(`/api/conversations/${await store('An old plan')}`);
	return store(name);
}

// Moves to a screen as a link in the app does, so the page does not load again.
export async function visit(page: Page, screen: Screen, conversation = ''): Promise<void> {
	await go(page, screen.route.replace('{conversation}', conversation));
	await expect(screen.ready(page), screen.name).toBeVisible();
	await expect(page.locator('main h1:visible').first()).toBeVisible();
}
