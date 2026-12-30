// Shared by the tests of wave UI-6: two loaded models like those of the approved prototype, with requests, measurements and agents.
import { expect, type Page } from '@playwright/test';
import { openApp, type OpenOptions } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const toast = (page: Page) => page.locator('.toast:not([inert])');

// The narrowest layout of the approved design. The screen itself must not need a sideways scroll there.
export const narrow = { width: 1000, height: 900 };
export const fits = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main, main .page')].every((item) => item.scrollWidth <= item.clientWidth));

const model = (id: string, name: string, size: number, extra: Record<string, unknown> = {}, metadata: Record<string, unknown> = {}) => ({
	id,
	display_name: name,
	path: `C:/Models/${name}.gguf`,
	size_bytes: size * GB,
	favorite: false,
	available: true,
	missing: false,
	draft_only: false,
	metadata,
	...extra
});

const states = (memory: number, read: number) => Array.from({ length: 128 }, (_, index) => ((index * 37) % 128 < memory ? '1' : (index * 37) % 128 < memory + read ? '2' : '0')).join('');

export const library = {
	models: [
		model('qwen4-35b', 'Qwen4-35B-A3B', 17.6, { favorite: true, speed: { tokens_per_second: 3.1, samples: 4, updated_ms: 1 } }, { architecture: 'qwen4moe', expert_count: 128, expert_used_count: 8, resident_bytes: 7.5 * GB, expert_bytes: 10.1 * GB, context_length: 262144, supports_tools: true }),
		model('qwen3.5-2b', 'Qwen3.5-2B', 1.6, {}, { architecture: 'qwen3', context_length: 32768, supports_tools: true }),
		model('gemma-4-12b', 'Gemma 4 12B', 7.3, {}, { architecture: 'gemma4', context_length: 8192, supports_tools: false })
	],
	revision: 1,
	catalog_revision: 1
};

export const loadedModels = {
	data: [
		{ id: 'qwen4-35b', status: { value: 'loaded' }, sparkmoe: { last_loaded: true } },
		{ id: 'qwen3.5-2b', status: { value: 'loaded' } },
		{ id: 'gemma-4-12b', status: { value: 'unloaded' } }
	],
	stale: false
};

const paging = (extra: Record<string, unknown>) => ({ enabled: false, process_rss_bytes: 0, cache_hit_rate: 0, cache_committed_bytes: 0, cache_limit_bytes: 0, resident_experts: 0, bytes_read: 0, experts: null, ...extra });

export const metrics = {
	models: {
		'qwen4-35b': {
			generating: true,
			writing: true,
			tokens_per_second: 3.1,
			prompt_tokens_per_second: 15.2,
			drive_bytes_per_second: 182 * MB,
			engine: true,
			paging: paging({ enabled: true, process_rss_bytes: 8.3 * GB, cache_hit_rate: 0.58, cache_committed_bytes: 2.3 * GB, cache_limit_bytes: 2.3 * GB, resident_experts: 900, bytes_read: 61.4 * GB, experts: { layer: 11, count: 128, states: states(74, 4) } })
		},
		'qwen3.5-2b': { generating: false, writing: false, tokens_per_second: 27.4, prompt_tokens_per_second: 210, drive_bytes_per_second: 0, engine: true, paging: paging({ process_rss_bytes: 1.6 * GB }) }
	},
	memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
};

const quiet = (index: number) => (index > 14 && index < 24) || (index > 38 && index < 43);
const series = (value: (index: number) => number | null) => Array.from({ length: 60 }, (_, index) => value(index));
const wave = (index: number) => Math.sin(index * 1.7) * 0.5 + Math.sin(index * 0.6) * 0.5;

// Five minutes with two quiet parts. More than half of the time is a wait for the drive.
export const activity = {
	models: {
		'qwen4-35b': {
			write: series((index) => (quiet(index) ? null : Number((3.1 + wave(index) * 0.3).toFixed(1)))),
			read: series((index) => (index % 12 === 0 ? 15 + wave(index) : null)),
			drive: series((index) => (quiet(index) ? 0 : Math.round((182 + wave(index) * 20) * MB))),
			hits: series((index) => (quiet(index) ? 0 : 580)),
			lookups: series((index) => (quiet(index) ? 0 : 1000)),
			wait_ms: series((index) => (quiet(index) ? 0 : 2700)),
			busy_ms: series((index) => (quiet(index) ? 0 : 5000))
		}
	}
};

const request = (id: number, secondsAgo: number, extra: Record<string, unknown>) => ({
	id,
	started_ms: Date.now() - secondsAgo * 1000,
	state: 'done',
	source: { kind: 'chat', id: '', name: '', network: false },
	protocol: 'chat',
	model: 'qwen4-35b',
	conversation: '',
	stream: true,
	queue_ms: 0,
	load_ms: 0,
	prompt_ms: 0,
	generation_ms: 0,
	duration_ms: 0,
	input_tokens: 0,
	cached_tokens: 0,
	processed_tokens: 0,
	output_tokens: 0,
	tokens_per_second: null,
	tool_calls: 0,
	drive_bytes: null,
	error: '',
	...extra
});

const claude = { kind: 'agent', id: 'claude-code', name: 'Claude Code', network: false };

export const requests = () => {
	const active = [request(9, 74, { state: 'writing', source: claude, protocol: 'messages', queue_ms: 100, prompt_ms: 6200, generation_ms: 67700, input_tokens: 18402, cached_tokens: 17050, output_tokens: 212, tokens_per_second: 3.1, tool_calls: 2, drive_bytes: 3.1 * GB })];
	return {
		today: 148,
		active,
		connected: [
			{ source: { kind: 'chat', id: '', name: '', network: false }, request: null, last_ms: Date.now() - 180_000 },
			{ source: claude, request: 9, last_ms: Date.now() }
		],
		requests: [
			request(8, 216, { request_id: 'req_00000000000000a8', prompt_ms: 3800, generation_ms: 52500, duration_ms: 57000, queue_ms: 700, input_tokens: 1284, cached_tokens: 1232, output_tokens: 168, tokens_per_second: 3.2, drive_bytes: 188 * MB }),
			request(7, 218, { source: { kind: 'helper', id: '', name: '', network: false }, conversation: 'conv-1', model: 'qwen3.5-2b', prompt_ms: 400, generation_ms: 330, duration_ms: 1000, input_tokens: 310, output_tokens: 9, tokens_per_second: 27.4 }),
			request(6, 1210, { request_id: 'req_00000000000000a6', state: 'error', source: { kind: 'agent', id: 'codex', name: 'Codex CLI', network: false }, protocol: 'responses', duration_ms: 12000, queue_ms: 12000, input_tokens: 22950, error: 'SE-CTX-EXCEEDED' }),
			request(5, 2000, { state: 'stopped', source: { kind: 'api', id: 'curl', name: 'curl', network: true }, prompt_ms: 900, generation_ms: 31000, duration_ms: 33000, load_ms: 1100, input_tokens: 24, output_tokens: 96, tokens_per_second: 3 })
		]
	};
};

export const connections = [
	{ connector: 'claude-code', model_id: 'qwen4-35b', project_dir: 'D:\\Projects\\spark-site', experimental: true, last_launch_ms: Date.now() - 3600_000 },
	{ connector: 'codex', model_id: 'gemma-4-12b', project_dir: 'D:\\Projects\\api-server', last_launch_ms: Date.now() - 86_400_000 }
];

export const counters = {
	enabled: true,
	cache_hits: 412906,
	cache_misses: 298114,
	evictions: 281560,
	pinned_experts: 96,
	bytes_read: 61.4 * GB,
	physical_bytes: 58.9 * GB,
	read_count: 34170,
	io_queue_us: 212_600_000,
	average_read_latency_us: 1840,
	cache_committed_bytes: 2.29 * GB,
	cache_limit_bytes: 2.3 * GB,
	process_rss_bytes: 9.9 * GB
};

export interface Setup extends OpenOptions {
	// POST /api/test/agents: the connections, the keys, the requests and the answers of the manager.
	manager?: Record<string, unknown>;
	// Saved settings of the server, such as {models_max: 3}.
	config?: Record<string, unknown>;
	// Changes of the live status, after the settings.
	status?: Record<string, unknown>;
}

// Opens a screen with two loaded models and a busy manager.
export async function open(page: Page, route: string, { manager = {}, config = {}, status = {}, live = {}, ...options }: Setup = {}): Promise<void> {
	await openApp(page, 'gallery', { level: 'advanced', live: { library, models: loadedModels, metrics, ...live }, ...options });
	await page.request.post('/api/test/agents', { data: { ...requests(), activity, counters, ...manager } });
	const saved = (await (await page.request.post('/api/config', { data: { models_max: 3, background_model: 'qwen3.5-2b', ...config } })).json()) as { status: Record<string, unknown> };
	await page.request.post('/api/test/live', { data: { status: { ...saved.status, pending: false, started_at_ms: Date.now() - (3 * 60 + 12) * 60_000, ...status } } });
	await page.evaluate((value) => (location.hash = value), `#/${route}`);
	await expect(page.locator('main h1:visible').first()).toBeVisible();
	await expect(page.locator('.page .page-title:visible')).toBeVisible();
}

export interface ManagerState {
	calls: { route: string; body?: Record<string, unknown> }[];
	connections: Record<string, unknown>[];
	access: { keys: { id: string; name: string }[]; network: { enabled: boolean } };
	config: Record<string, unknown>;
}

// What the UI asked the manager to do.
export const manager = async (page: Page): Promise<ManagerState> => (await page.request.get('/api/test/agents')).json() as Promise<ManagerState>;

export const callsTo = async (page: Page, route: string) => (await manager(page)).calls.filter((call) => call.route === route);
