// Wave UI-7 stand-in for the manager: the application settings, the hardware and the drive speed, the engines,
// the update check, the settings file, and the reset. The same answers and the same refusals as sparkmoe.cpp.
const GB = 1024 ** 3;
const MIB = 1024 ** 2;
const DAY = 24 * 60 * 60 * 1000;
export const APP_VERSION = '0.9.0';
export const ENGINE_COMMIT = 'b6d2ba3c8e1f47a0';

export function freshApplication() {
	return {
		revision: 1,
		locale: 'he',
		background_mode: true,
		launch_at_login: false,
		power_saving_on_battery: false,
		default_model: '',
		last_loaded_model: '',
		keepalive_seconds: 30,
		process_priority: 'normal',
		memory_reserve_mib: 0,
		memory_reserve_auto_mib: 3072,
		backup_enabled: false,
		backup_directory: '',
		log_retention_days: 7,
		log_total_mib: 200,
		log_level: 'info',
		trash_days: 30,
		log_content: false,
		update_check: true,
		notifications: true,
		quick_ask_keys: 'Ctrl+Shift+Space',
		quick_ask_state: 'ready',
		copy_status: { done: true, folder: '', error: '' },
		backup_status: { last_ms: 0, file: '', error: '', running: false },
		update_status: { checked_ms: 0, current: APP_VERSION, latest: '', available: false, url: '', error: '' }
	};
}

function freshHardware() {
	return {
		cpu: { name: 'AMD Ryzen 7 7840U', cores: 8, threads: 16, performance_cores: 0, efficiency_cores: 0, isa: ['SSE4.2', 'AVX', 'AVX2', 'FMA', 'F16C'] },
		memory: { total_mib: 16 * 1024, available_mib: 9.6 * 1024 },
		gpus: [{ name: 'AMD Radeon 780M', vendor: 'amd', dedicated_mib: 512, shared_mib: 8 * 1024, integrated: true }],
		os: { name: 'Windows 11 Home', version: '24H2', build: 26100 },
		drive: { root: 'C:\\', kind: 'nvme', bus: 'NVMe', model: 'Samsung SSD 990 PRO 1TB', total_bytes: 1000 * GB, free_bytes: 212 * GB, folder: 'C:/Models', speed: null },
		engine_backend: 'cpu',
		gpu_in_use: false
	};
}

const OFFERED = [
	{ id: 'vulkan-c4f1a2b9d03e', backend: 'vulkan', fits: true, bytes: 42 * MIB, release: 'b6123' },
	{ id: 'cuda-c4f1a2b9d03e', backend: 'cuda', fits: false, bytes: 380 * MIB, release: 'b6123' },
	{ id: 'vulkan-a01b2c3d4e5f', backend: 'vulkan', fits: true, bytes: 41 * MIB, release: 'b6080' }
];

// The keys of an application setting and the checks of set_application_field in sparkmoe.cpp.
function checkField(next, key, value, library) {
	const flags = ['background_mode', 'launch_at_login', 'power_saving_on_battery', 'backup_enabled', 'log_content', 'update_check', 'notifications'];
	if (flags.includes(key)) {
		if (typeof value !== 'boolean') throw new Error(`${key} is true or false.`);
		if (key === 'log_content') next.log_content_until_ms = value ? Date.now() + DAY : undefined;
	} else if (key === 'process_priority') {
		if (value !== 'normal' && value !== 'high') throw new Error('Choose a normal or high priority.');
	} else if (key === 'memory_reserve_mib') {
		if (!Number.isInteger(value)) throw new Error('The memory for Windows is a whole number of MiB.');
		if (value !== 0 && (value < 512 || value > 14 * 1024)) throw new Error('Keep between 0.5 GB and 14 GB for Windows.');
	} else if (key === 'backup_directory') {
		if (typeof value !== 'string' || (value && !/^[A-Za-z]:[\\/]/.test(value))) throw new Error('The backup folder does not exist.');
	} else if (key === 'log_retention_days') {
		if (![3, 7, 30].includes(value)) throw new Error('Keep logs for 3, 7 or 30 days.');
	} else if (key === 'log_total_mib') {
		if (![50, 200, 1000].includes(value)) throw new Error('Keep 50, 200 or 1000 MiB of logs.');
	} else if (key === 'log_level') {
		if (!['error', 'warn', 'info', 'debug', 'trace'].includes(value)) throw new Error('The log level is error, warn, info, debug or trace.');
	} else if (key === 'trash_days') {
		if (![0, 7, 30, 90].includes(value)) throw new Error('Keep deleted conversations for 7, 30 or 90 days, or 0 to keep them.');
	} else if (key === 'locale') {
		if (value !== 'he' && value !== 'en') throw new Error('Choose Hebrew or English.');
	} else if (key === 'default_model') {
		if (typeof value !== 'string' || (value && !library().some((model) => model.id === value))) throw new Error('Default model is not in the library.');
	} else if (key === 'keepalive_seconds') {
		if (!Number.isInteger(value) || value < 0 || value > 600) throw new Error('Keep-alive must be 0 to 600 seconds.');
	} else if (key === 'quick_ask_keys') {
		if (typeof value !== 'string' || (value && !/^((Ctrl|Alt|Shift|Win)\+)+(Space|[A-Z0-9]|F\d+)$/.test(value))) throw new Error('This shortcut is not valid.');
		// In these tests another program has Ctrl+Alt+Q.
		next.quick_ask_state = !value ? 'off' : value === 'Ctrl+Alt+Q' ? 'taken' : 'ready';
	} else throw new Error('Unknown application setting.');
	next[key] = value;
}

export function createSettings({ application, setApplication, ui, setUi, library, busy, publish }) {
	let hardware;
	let engines;
	let checked;
	let script;
	let pendingImport;
	let exports;

	function reset() {
		hardware = freshHardware();
		engines = { installed: [], active: '', choice: 'auto', automatic: '' };
		checked = false;
		// What the next answers do: measure fails, the update check fails, the import is cancelled, an engine rolls back.
		script = { measureError: '', updateError: '', importCancelled: false, rollback: '', measureDelayMs: 300 };
		pendingImport = null;
		exports = [];
	}

	function enginesState(check) {
		if (check) checked = Date.now();
		const state = {
			installed: engines.installed,
			active: engines.active,
			choice: engines.choice,
			automatic: engines.automatic,
			bundled: { backend: 'cpu', commit: ENGINE_COMMIT, variant: 'avx2' },
			application_version: APP_VERSION
		};
		if (checked) Object.assign(state, { available: OFFERED, checked_ms: checked });
		return state;
	}

	function newestFit() {
		return engines.installed.find((engine) => engine.fits)?.id ?? '';
	}

	function commit(next) {
		if (next.backup_enabled && !next.backup_directory) throw new Error('Choose a folder for the backups first.');
		const before = application();
		// The first backup runs when the backup is turned on.
		if (next.backup_enabled && (!before.backup_enabled || before.backup_directory !== next.backup_directory)) {
			next.backup_status = { last_ms: Date.now(), file: `${next.backup_directory}\\spark-edge-conversations-${new Date().toISOString().slice(0, 10)}.zip`, error: '', running: false };
		}
		setApplication({ ...next, revision: before.revision + 1 });
		publish('application');
		return application();
	}

	function preview() {
		const created = new Date(Date.now() - 3 * DAY).toISOString();
		return {
			name: 'spark-edge-settings.json',
			created,
			changes: [
				{ group: 'application', key: 'process_priority', from: 'normal', to: 'high' },
				{ group: 'application', key: 'launch_at_login', from: false, to: true },
				{ group: 'ui', key: 'theme', from: ui().values.theme ?? null, to: 'dark' },
				{ group: 'keys', key: 'access_keys', from: 0, to: 2 }
			],
			skipped: [{ group: 'models', key: 'D:/Old models/llama-3-8b.gguf', reason: 'The file is not on this computer.' }],
			secrets: true,
			restart: true
		};
	}

	async function handle(method, url, body) {
		const route = `${method} ${url.pathname}`;
		switch (route) {
			case 'POST /api/application': {
				if (!body || body.revision !== application().revision) return [409, { error: 'Settings changed in another window.' }];
				const next = { ...application() };
				try {
					for (const [key, value] of Object.entries(body)) if (key !== 'revision') checkField(next, key, value, library);
					return [200, commit(next)];
				} catch (error) {
					return [400, { error: error.message }];
				}
			}
			case 'GET /api/hardware':
				return [200, hardware];
			case 'POST /api/hardware/measure': {
				await new Promise((resolve) => setTimeout(resolve, script.measureDelayMs));
				if (script.measureError) return [500, { error: script.measureError }];
				const before = hardware.drive.speed?.bytes_per_second ?? 0;
				const speed = before ? 1980 * MIB : 2150 * MIB;
				hardware = { ...hardware, drive: { ...hardware.drive, speed: { bytes_per_second: speed, measured_ms: Date.now(), source: 'test-file', bytes: 512 * MIB, elapsed_ms: 238 } } };
				return [200, hardware];
			}
			case 'GET /api/engines':
				return [200, enginesState(url.searchParams.get('check') === '1')];
			case 'POST /api/engines/download': {
				const engine = OFFERED.find((item) => item.id === body?.id);
				if (!engine) return [400, { error: 'Unknown engine.' }];
				if (!engine.fits) return [400, { error: 'This engine does not fit this computer.' }];
				await new Promise((resolve) => setTimeout(resolve, 200));
				if (!engines.installed.some((item) => item.id === engine.id)) engines.installed = [...engines.installed, { id: engine.id, backend: engine.backend, fits: true, release: engine.release }];
				engines.automatic = newestFit();
				return [200, { installed: engines.installed }];
			}
			case 'POST /api/engines/apply': {
				if (busy()) return [409, { error: 'Wait for active requests to finish before switching engines.', code: 'requests-active' }];
				const choice = body?.id === 'auto' ? 'auto' : 'manual';
				const id = choice === 'auto' ? newestFit() : String(body?.id ?? '');
				if (id && !engines.installed.some((item) => item.id === id)) return [400, { error: 'Engine is not installed.' }];
				if (id && id === script.rollback) return [409, { error: 'The engine stopped while it started (exit code -1073741515).', code: 'engine-rolled-back' }];
				engines = { ...engines, active: id, choice };
				return [200, { active: id, choice }];
			}
			case 'POST /api/updates/check': {
				const status = script.updateError
					? { ...application().update_status, checked_ms: Date.now(), error: script.updateError }
					: { checked_ms: Date.now(), current: APP_VERSION, latest: '0.10.0', available: true, url: 'https://github.com/menachem-dadon/Spark-Edge/releases/tag/v0.10.0', error: '' };
				if (script.updateError) return [502, { error: script.updateError }];
				setApplication({ ...application(), update_status: status });
				publish('application');
				return [200, status];
			}
			case 'GET /api/about':
				return [200, { version: APP_VERSION, engine_commit: ENGINE_COMMIT, variant: 'avx2', licenses: 'C:/Program Files/Spark Edge/licenses' }];
			case 'POST /api/settings/export': {
				const name = `spark-edge-settings-${new Date().toISOString().slice(0, 10)}.json`;
				exports.push({ include_secrets: body?.include_secrets === true });
				return [200, { path: `C:/Users/Tester/Downloads/${name}`, name, folder: 'C:/Users/Tester/Downloads' }];
			}
			case 'POST /api/settings/import': {
				if (script.importCancelled) return [200, { cancelled: true }];
				pendingImport = { token: `import-${Date.now()}`, ...preview() };
				return [200, pendingImport];
			}
			case 'POST /api/settings/import/apply': {
				if (!pendingImport || body?.token !== pendingImport.token) return [409, { error: 'Choose the settings file again.' }];
				const { changes, skipped, secrets, restart } = pendingImport;
				pendingImport = null;
				setApplication({ ...application(), process_priority: 'high', launch_at_login: true, revision: application().revision + 1 });
				publish('application');
				setUi({ revision: ui().revision + 1, values: { ...ui().values, theme: 'dark' } });
				publish('ui');
				return [200, { changes, skipped, secrets, restart }];
			}
			case 'POST /api/settings/reset': {
				if (body?.confirm !== 'reset') return [400, { error: 'Send confirm: reset to reset the settings.' }];
				const keep = application();
				setApplication({ ...freshApplication(), locale: keep.locale, last_loaded_model: keep.last_loaded_model, revision: keep.revision + 1 });
				publish('application');
				// Only what belongs to this computer stays (local_ui_preference in sparkmoe.cpp): the theme and the level go back too.
				const values = Object.fromEntries(Object.entries(ui().values).filter(([key]) => ['onboarding', 'chatImport'].includes(key)));
				setUi({ revision: ui().revision + 1, values });
				publish('ui');
				return [200, { ok: true, restart: false }];
			}
			// Test controls.
			case 'POST /api/test/settings':
				script = { ...script, ...(body ?? {}) };
				if (body?.hardware) hardware = { ...hardware, ...body.hardware };
				return [200, script];
			case 'GET /api/test/settings':
				return [200, { exports, engines, hardware }];
		}
		return null;
	}

	reset();
	return { reset, handle };
}
