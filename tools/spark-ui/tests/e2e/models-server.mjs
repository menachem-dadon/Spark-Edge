// The models part of the test manager: library, model settings, loading, downloads, model folders and storage.
// It keeps the same rules as the manager where the UI depends on them (revisions, 409 on a stale save, honest answers).
const GB = 1024 ** 3;
const MB = 1024 ** 2;

export function defaultProfile() {
	return {
		context_mode: 'auto', memory_mode: 'auto', gpu_layers: 0, gpu_expert_cache_mib: 0, worker_engine: '', mode: 'auto', cache: 2048, cache_mode: '',
		ple_cache_mib: 64, slots: 0, io_threads: 4, io_mode: 'buffered', cache_policy: 'hybrid', overlap: 'off', prefetch: 'off',
		dense_residency: 'auto', paged_layers: 0, inference_threads: 0, cpu_repack: 'auto', ctx_size: 8192, batch_size: 1024, ubatch_size: 512,
		parallel: 1, ctx_checkpoints: 32, cache_ram_mib: 8192, cache_reuse: 256, cache_type_k: 'f16', cache_type_v: 'f16', context_shift: false,
		reasoning: 'default', chat_reasoning: {}, knowledge_cutoff: '', chat_context: 'auto', speculative_types: '', mtp_enabled: false, mtp_model: '', chat_template_file: '', mtp_cache_mib: 512,
		mtp_draft_tokens: 3, mtp_min_tokens: 0, mtp_p_min: 0, mtp_threads: 0, mtp_backend_sampling: true, ngram_options: {}, vision: true, image_max_tokens: 0
	};
}

function recommendation(model) {
	const moe = (model?.metadata?.expert_count ?? 0) > 1;
	const size = (model?.size_bytes ?? 0) / MB;
	return {
		ctx_size: 32768, cache_mib: 2355, cache_recommended_mib: 2355, cache_min_mib: 1093, cache_max_mib: 11980, cache_room_mib: 2355, resident_mib: moe ? 1638 : Math.round(size), expert_mib: moe ? Math.round(size - 1638) : 0, estimated_kv_mib: 1024,
		memory_budget_mib: 6144, fits_in_ram: !moe, memory_fit: 'estimated', memory_source: 'estimated', supports_reasoning: true,
		supports_mtp: Boolean(model?.metadata?.supports_mtp), supports_vision: Boolean(model?.mmproj), projector_mib: model?.mmproj ? 861 : 0, total_ram_mib: 16384
	};
}

// What the speculative decoding menu can offer, as the manager finds it: the engine knows every type, a model with MTP
// layers has MTP built in, and a Qwen model gets the small Qwen model (same vocabulary) and an MTP file of its own.
export function speculation(model, library = []) {
	const drafts = [];
	if (/^qwen/i.test(model?.metadata?.architecture ?? '')) {
		const small = library.find((entry) => entry.id === 'qwen3-0.6b');
		if (small) drafts.push({ path: small.path, name: small.display_name, file: small.path.split('/').pop(), kind: 'draft-simple', size_bytes: small.size_bytes });
		drafts.push({ path: 'C:/Models/mtp-Qwen3-30B-A3B.gguf', name: 'mtp-Qwen3-30B-A3B.gguf', file: 'mtp-Qwen3-30B-A3B.gguf', kind: 'draft-mtp', size_bytes: 0.4 * GB });
	}
	return {
		engine_types: ['draft-simple', 'draft-eagle3', 'draft-mtp', 'draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr', 'ngram-simple', 'ngram-map-k', 'ngram-map-k4v', 'ngram-mod', 'ngram-cache'],
		mtp_builtin: Boolean(model?.metadata?.supports_mtp),
		drafts
	};
}

// What the engine gets from the settings at a load, as the manager works it out. The settings that go with each request are not here,
// and neither are the ones that nothing uses now.
function loadSettings(profile, model) {
	const { reasoning, chat_reasoning, knowledge_cutoff, chat_context, cache_reuse, mtp_enabled, ...rest } = profile;
	const method = profile.speculative_types || (mtp_enabled ? 'draft-mtp' : '');
	rest.speculative_types = method;
	if (profile.context_mode === 'auto') delete rest.ctx_size;
	if (profile.cache_mode !== 'fixed') delete rest.cache;
	if (!model?.metadata?.streamed_bytes) delete rest.ple_cache_mib;
	if (!model?.mmproj) for (const key of ['vision', 'image_max_tokens']) delete rest[key];
	if (!method.startsWith('draft-')) for (const key of ['mtp_model', 'mtp_draft_tokens', 'mtp_min_tokens', 'mtp_p_min', 'mtp_threads', 'mtp_backend_sampling']) delete rest[key];
	if (method !== 'draft-mtp') delete rest.mtp_cache_mib;
	if (!method.startsWith('ngram-')) delete rest.ngram_options;
	return rest;
}

// The library id of a file, made from its name as the manager makes it.
function slug(name) {
	return name.toLowerCase().replace(/_/g, '-').replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'model';
}

export function createModels({ live, publish, chat }) {
	let profiles = new Map();
	let downloadSettings;
	let folders;
	let config;
	let promptCacheBytes;
	let browse;
	// What a test changes in the memory plan, for example the free memory.
	let plan = {};
	// How long a load takes, and the number of the last load of each model: a load that was stopped does not end later.
	let loadMs = 700;
	// A model that writes an answer now cannot be deleted.
	let busyDelete = false;
	const loads = new Map();
	// Removed models by file, so adding the same file again brings back the same id, as in the manager.
	let removed = new Map();
	let nextJob = 1;
	const timers = new Set();

	let compare;
	// The model that was loaded next to another one.
	let pair;
	// The repositories whose lists of files were asked for.
	let asked;

	function reset() {
		for (const timer of timers) clearTimeout(timer);
		timers.clear();
		profiles = new Map();
		downloadSettings = { verify: true, huggingface: true, directory: 'C:/Models', default_directory: 'C:/Models', custom_directory: false, account: { connected: false, name: '' } };
		folders = [{ path: 'C:/Models', primary: true, exists: true, models: 3, size_bytes: 26.5 * GB }];
		config = { model_directory: 'C:/Models', extra_model_directories: [], port: 0, manager_port: Number(process.env.SPARK_UI_TEST_PORT ?? 4179), models_max: 1, models_autoload: true, background_model: '', prompt_disk_cache: true, prompt_disk_cache_gib: 16 };
		promptCacheBytes = 3.2 * GB;
		browse = { cancelled: true };
		plan = {};
		loadMs = 700;
		busyDelete = false;
		asked = [];
		compare = { fit: 'fits', refuses: '', failing: '', busy: null, asked: [] };
		pair = null;
		loads.clear();
		removed = new Map();
		nextJob = 1;
	}
	reset();

	function later(ms, run) {
		const timer = setTimeout(() => {
			timers.delete(timer);
			run();
		}, ms);
		timers.add(timer);
	}

	const libraryModel = (id) => live().library.models.find((model) => model.id === id);

	function profileState(id) {
		const model = libraryModel(id);
		if (!profiles.has(id)) profiles.set(id, { profile: defaultProfile(), revision: 1, applied: null, override: false });
		const entry = profiles.get(id);
		const loaded = live().models.data.some((item) => item.id === id && item.status.value === 'loaded');
		const wanted = loadSettings(entry.profile, model);
		const given = loaded && entry.applied ? loadSettings(entry.applied, model) : null;
		const pending = given !== null && JSON.stringify(given) !== JSON.stringify(wanted);
		const changed = pending ? Object.keys(entry.applied).filter((key) => JSON.stringify(given[key]) !== JSON.stringify(wanted[key]) && JSON.stringify(entry.applied[key]) !== JSON.stringify(entry.profile[key])) : [];
		return {
			model: id,
			is_override: entry.override,
			profile: entry.profile,
			defaults: defaultProfile(),
			revision: entry.revision,
			recommendation: { ...recommendation(model), ...plan },
			speculation: speculation(model, live().library.models),
			thinking: chat().caps(),
			applied_profile: loaded ? entry.applied : null,
			pending,
			pending_changes: Object.fromEntries(changed.map((key) => [key, entry.applied[key]])),
			// A fixed cache of a running model follows the saved size.
			reload_keys: Object.keys(wanted).filter((key) => key !== 'cache' || entry.applied?.cache_mode !== 'fixed')
		};
	}

	// Models that load without the parts that crash most.
	const careful = new Set();

	function setRuntime(id, status) {
		const state = live();
		const data = state.models.data.filter((item) => item.id !== id);
		data.push({ id, status, ...(careful.has(id) ? { sparkmoe: { careful: true } } : {}) });
		state.models = { ...state.models, data };
		publish('models');
	}

	// Loading walks through the engine stages, as the router reports them. The only slot is given up by the model that held it.
	function load(id, beside = false) {
		if (!beside) pair = null;
		for (const item of config.models_max === 1 && !beside ? live().models.data : []) if (item.id !== id && item.id !== config.background_model && item.status.value !== 'unloaded') setRuntime(item.id, { value: 'unloaded' });
		const entry = profiles.get(id) ?? profiles.set(id, { profile: defaultProfile(), revision: 1, applied: null, override: false }).get(id);
		entry.applied = structuredClone(entry.profile);
		const turn = (loads.get(id) ?? 0) + 1;
		loads.set(id, turn);
		const goesOn = () => loads.get(id) === turn && live().models.data.some((item) => item.id === id && item.status.value === 'loading');
		setRuntime(id, { value: 'loading', progress: { stages: ['text_model'], current: 'text_model', value: 0 }, load: 0 });
		later(loadMs * 0.4, () => goesOn() && setRuntime(id, { value: 'loading', progress: { stages: ['text_model'], current: 'text_model', value: 0.5 }, load: 0.5 }));
		const fails = compare.failing === id;
		if (fails) compare.failing = '';
		later(loadMs, () => goesOn() && setRuntime(id, fails ? { value: 'unloaded', failed: true, exit_code: 1 } : { value: 'loaded' }));
	}

	function publishLibrary(change) {
		const state = live();
		state.library = { ...state.library, models: change(state.library.models), revision: state.library.revision + 1 };
		publish('library');
		return state.library;
	}

	function jobs() {
		return live().downloads;
	}

	function publishDownloads(change) {
		const state = live();
		state.downloads = { ...state.downloads, jobs: change(state.downloads.jobs) };
		publish('downloads');
		return state.downloads;
	}

	const catalogs = {
		'unsloth/Qwen4-35B-A3B-GGUF': {
			repo: 'unsloth/Qwen4-35B-A3B-GGUF', revision: 'main', gated: false, downloads: 412000, likes: 900, pipeline_tag: 'image-text-to-text', architecture: 'qwen3moe',
			params: 35e9, context_length: 262144, supports_tools: true, supports_vision: true, moe: true, active_params: 3e9, model_card_url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF',
			files: [
				{ name: 'Qwen4-35B-A3B-Q3_K_M.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/Qwen4-35B-A3B-Q3_K_M.gguf', size_bytes: 15.1 * GB, parts: 1, quant: 'Q3_K_M', sha256: '' },
				{ name: 'Qwen4-35B-A3B-UD-IQ4_NL.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/Qwen4-35B-A3B-UD-IQ4_NL.gguf', size_bytes: 17.6 * GB, parts: 1, quant: 'UD-IQ4_NL', sha256: '' },
				{ name: 'Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf', size_bytes: 36.9 * GB, parts: 2, quant: 'Q8_0', sha256: '' }
			],
			projectors: [
				{ name: 'mmproj-F16.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/mmproj-F16.gguf', size_bytes: 861 * MB, quant: 'F16' },
				{ name: 'mmproj-Q8_0.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/mmproj-Q8_0.gguf', size_bytes: 460 * MB, quant: 'Q8_0' }
			],
			mtp_files: [{ name: 'Qwen4-35B-A3B-MTP-Q8_0.gguf', url: 'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/Qwen4-35B-A3B-MTP-Q8_0.gguf', size_bytes: 0.4 * GB, quant: 'Q8_0' }],
			supports_reasoning: true
		},
		// Gated: Hugging Face asks for an account and the terms of the model (wave UI-8.1).
		'google/gemma-5-1b-it-GGUF': {
			repo: 'google/gemma-5-1b-it-GGUF', revision: 'main', gated: true, access: 'account', downloads: 52000, likes: 120, pipeline_tag: 'text-generation', architecture: 'gemma3',
			params: 1e9, context_length: 32768, supports_tools: false, supports_vision: false, moe: false, active_params: null, model_card_url: 'https://huggingface.co/google/gemma-5-1b-it-GGUF',
			files: [{ name: 'gemma-5-1b-it-Q4_0.gguf', url: 'https://huggingface.co/google/gemma-5-1b-it-GGUF/resolve/main/gemma-5-1b-it-Q4_0.gguf', size_bytes: 0.7 * GB, parts: 1, quant: 'Q4_0', sha256: '' }],
			projectors: []
		},
		'Qwen/Qwen4-4B-Instruct-GGUF': {
			repo: 'Qwen/Qwen4-4B-Instruct-GGUF', revision: 'main', gated: false, downloads: 96000, likes: 300, pipeline_tag: 'text-generation', architecture: 'qwen3',
			params: 4e9, context_length: 32768, supports_tools: true, supports_vision: false, moe: false, active_params: null, model_card_url: 'https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF',
			files: [
				{ name: 'Qwen4-4B-Instruct-Q4_K_M.gguf', url: 'https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q4_K_M.gguf', size_bytes: 2.6 * GB, parts: 1, quant: 'Q4_K_M', sha256: '' },
				{ name: 'Qwen4-4B-Instruct-Q8_0.gguf', url: 'https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q8_0.gguf', size_bytes: 4.3 * GB, parts: 1, quant: 'Q8_0', sha256: '' }
			],
			projectors: []
		}
	};

	// More results than one screen shows, for the lists of files that come only when their card is near.
	for (let number = 1; number <= 20; number++) {
		const name = `Ladder-${String(number).padStart(2, '0')}-8B`;
		const repo = `lab/${name}-GGUF`;
		const file = (quant, gb) => ({ name: `${name}-${quant}.gguf`, url: `https://huggingface.co/${repo}/resolve/main/${name}-${quant}.gguf`, size_bytes: gb * GB, parts: 1, quant, sha256: '' });
		catalogs[repo] = {
			repo, revision: 'main', gated: false, downloads: 9000 - number, likes: 5, pipeline_tag: 'text-generation', architecture: 'llama', params: 8e9, context_length: 32768, supports_tools: true, supports_vision: false,
			moe: false, active_params: null, base_model: `lab/${name}`, model_card_url: `https://huggingface.co/${repo}`, files: [file('Q4_K_M', 4.9), file('Q8_0', 8.5), file('F16', 16)], projectors: []
		};
		// Many versions, by name, like the large repositories have.
		const many = { BF16: 16, IQ4_XS: 4.5, Q2_K: 3.2, Q2_K_L: 3.3, Q3_K_L: 4.3, Q3_K_M: 4, Q3_K_S: 3.7, Q4_0: 4.7, Q4_1: 5.1, Q4_K_M: 4.9, Q4_K_S: 4.6, Q5_K_M: 5.7, Q5_K_S: 5.6, Q6_K: 6.6, Q8_0: 8.5, 'UD-IQ1_M': 2.4, 'UD-IQ1_S': 2.2, 'UD-IQ2_M': 3, 'UD-Q2_K_XL': 3.5, 'UD-Q3_K_XL': 4.2, 'UD-Q4_K_XL': 5 };
		if (number === 3) catalogs[repo].files = Object.entries(many).map(([quant, gb]) => file(quant, gb));
	}

	// The repositories the first-run wizard offers (src/lib/features/onboarding/picks.ts). Only the catalog route knows them,
	// so the search results of the other tests stay the same.
	function wizardCatalog(repo, sizes, { moe = false, projector = '' } = {}) {
		const file = (name, bytes) => ({ name, url: `https://huggingface.co/${repo}/resolve/main/${name}`, size_bytes: bytes });
		const files = Object.entries(sizes).map(([name, gb]) => ({ ...file(name, gb * GB), parts: name.includes('-of-') ? 2 : 1, quant: /(UD-)?I?Q\d\w*/i.exec(name.split('/').pop())?.[0].toUpperCase() ?? '', sha256: '' }));
		const vision = projector !== '';
		const projectors = vision ? [file('mmproj-F32.gguf', 1700 * MB), file(projector, 854 * MB)] : [];
		return { repo, revision: 'main', gated: false, downloads: 1000, likes: 10, pipeline_tag: vision ? 'image-text-to-text' : 'text-generation', architecture: '', params: 0, context_length: 32768, supports_tools: true, supports_vision: vision, moe, active_params: null, model_card_url: `https://huggingface.co/${repo}`, files, projectors };
	}
	const wizardCatalogs = Object.fromEntries(
		[
			wizardCatalog('LiquidAI/LFM3-1.7B-GGUF', { 'LFM3-1.7B-Q4_K_M.gguf': 1.02, 'LFM3-1.7B-Q8_0.gguf': 1.8 }),
			wizardCatalog('unsloth/Qwen3.5-4B-GGUF', { 'Qwen3.5-4B-Q4_K_M.gguf': 2.55, 'Qwen3.5-4B-UD-Q4_K_XL.gguf': 2.7 }, { projector: 'mmproj-F16.gguf' }),
			wizardCatalog('google/gemma-4-E4B-it-qat-q4_0-gguf', { 'gemma-4-E4B_q4_0-it.gguf': 4.8 }, { projector: 'gemma-4-E4B-it-mmproj.gguf' }),
			wizardCatalog('google/gemma-4-E2B-it-qat-q4_0-gguf', { 'gemma-4-E2B_q4_0-it.gguf': 3.12 }, { projector: 'gemma-4-E2B-it-mmproj.gguf' })
		].map((item) => [item.repo, item])
	);

	const off = () => ({ error: 'Hugging Face is turned off. Turn it on in Settings, Models and storage.' });

	// Returns [status, body] for a models route, or undefined when the route is not one of them.
	async function handle(method, url, body) {
		const route = `${method} ${url.pathname}`;
		const param = (name) => url.searchParams.get(name) ?? '';
		switch (route) {
			case 'GET /api/library':
				return [200, live().library];
			case 'POST /api/library': {
				const path = String(body?.path ?? '');
				if (!/\.gguf$/i.test(path)) return [400, { error: 'Select a readable GGUF file or model folder.' }];
				if (live().library.models.some((model) => model.path === path)) return [200, live().library];
				const stem = path.split(/[\\/]/).pop().replace(/\.gguf$/i, '');
				const model = removed.get(path) ?? { id: slug(stem), display_name: stem, path, size_bytes: 4.1 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { params: 4e9 }, ...(/embed|rerank/i.test(stem) && { purpose: /rerank/i.test(stem) ? 'rerank' : 'embedding' }) };
				removed.delete(path);
				return [200, publishLibrary((models) => [...models, { ...model, favorite: false, display_name: stem }])];
			}
			case 'PATCH /api/library': {
				const model = libraryModel(body?.id);
				if (!model) return [400, { error: 'Model not found.' }];
				const next = { ...model };
				if (body.display_name !== undefined) next.display_name = body.display_name;
				if (body.favorite !== undefined) next.favorite = body.favorite;
				if (body.path !== undefined) Object.assign(next, { path: body.path, missing: false, available: true });
				return [200, publishLibrary((models) => models.map((item) => (item.id === next.id ? next : item)))];
			}
			case 'GET /api/library/delete':
			case 'POST /api/library/delete': {
				const model = libraryModel(method === 'GET' ? param('model') : body?.model);
				if (!model) return [404, { error: { message: 'Model not found.', spark_edge_code: 'SE-REQ-MODEL-NOT-FOUND' } }];
				const files = [{ path: model.path, size_bytes: model.size_bytes }];
				if (method === 'GET') return [200, { files, size_bytes: model.size_bytes, kept: model.shared_part ? [model.shared_part] : [] }];
				if (busyDelete) return [409, { error: { message: `The model '${model.display_name}' is answering now.`, spark_edge_code: 'SE-BUSY-DELETE', model: model.display_name } }];
				if (live().models.data.some((item) => item.id === model.id && item.status.value !== 'unloaded')) setRuntime(model.id, { value: 'unloaded' });
				return [200, { ...publishLibrary((models) => models.filter((item) => item.id !== model.id)), deleted_bytes: model.size_bytes }];
			}
			case 'POST /api/test/busy-delete':
				busyDelete = Boolean(body?.busy);
				return [200, { ok: true }];
			case 'DELETE /api/library': {
				const model = libraryModel(param('id'));
				if (!model) return [400, { error: 'Model not found.' }];
				removed.set(model.path, model);
				return [200, publishLibrary((models) => models.filter((item) => item.id !== model.id))];
			}
			case 'POST /api/browse-model-file':
			case 'POST /api/browse-model-directory':
				return [200, browse];
			case 'POST /api/reveal':
				return [200, { ok: true, opened: false }];
			case 'GET /api/model-profile':
				return libraryModel(param('model')) ? [200, profileState(param('model'))] : [400, { error: 'Unknown model.' }];
			case 'POST /api/model-profile':
			case 'DELETE /api/model-profile': {
				const id = method === 'DELETE' ? param('model') : body?.model;
				profileState(id);
				const entry = profiles.get(id);
				const revision = method === 'DELETE' ? Number(param('revision')) : body?.revision;
				if (revision !== undefined && revision !== entry.revision) return [409, { error: 'Model settings changed in another window. Reload them before saving.' }];
				if (method === 'DELETE') Object.assign(entry, { profile: defaultProfile(), override: false });
				else {
					for (const key of Object.keys(body.profile ?? {})) if (!(key in entry.profile)) return [400, { error: `Unknown model setting: ${key}` }];
					if (body.profile.parallel > 1 && entry.profile.mode !== 'off') return [400, { error: 'expert paging currently requires one parallel chat slot' }];
					Object.assign(entry, { profile: { ...entry.profile, ...body.profile }, override: true });
					if (entry.applied?.cache_mode === 'fixed' && entry.profile.cache_mode === 'fixed') entry.applied.cache = entry.profile.cache;
				}
				entry.revision++;
				return [200, { ...profileState(id), ok: true, router_reloaded: false }];
			}
			case 'POST /api/model-apply': {
				const id = body?.model;
				const entry = profiles.get(id);
				if (entry) entry.applied = structuredClone(entry.profile);
				load(id);
				return [200, profileState(id)];
			}
			case 'POST /api/models/recover': {
				const id = body?.model;
				if (body?.how === 'careful') careful.add(id);
				load(id);
				return [200, { ok: true }];
			}
			case 'POST /models/load':
				careful.delete(body?.model);
				if (!libraryModel(body?.model)) return [400, { error: { message: 'Unknown model.', type: 'invalid_request_error' } }];
				if (compare.busy) return [409, { error: { message: 'Another model answers now.', spark_edge_code: 'SE-BUSY-LIMIT', ...compare.busy } }];
				load(body.model);
				return [200, { success: true }];
			case 'POST /models/unload': {
				// Requests that end now do not refuse the unload when the UI waits for them, and "stop" ends the others.
				const id = body?.model;
				for (let at = 0; at < 20 && body?.wait && chat().busy(id); at += 1) await new Promise((done) => setTimeout(done, 50));
				if (body?.stop) chat().stop(id);
				else if (chat().busy(id)) {
					const params = body?.wait ? { busy_model: id, kind: 'chat', name: '', requests: 1 } : {};
					return [409, { error: { message: 'The model is in use.', type: 'invalid_request_error', code: 'model_busy', spark_edge_code: body?.wait ? 'SE-BUSY-UNLOAD' : 'SE-BUSY-ACTIVE-REQUESTS', ...params } }];
				}
				setRuntime(id, { value: 'unloaded' });
				return [200, { success: true }];
			}
			// Two models side by side (wave UI-11). A test sets the fit, a refusal of the pair, a model whose next load fails, and who
			// keeps the only place.
			case 'POST /api/test/compare':
				compare = { ...compare, ...body };
				return [200, compare];
			case 'GET /api/compare':
				return [200, { fit: compare.fit, loaded: false, pair: pair !== null, size_mib: 1800, free_mib: 1536, missing_mib: compare.fit === 'none' ? 2048 : 0, estimate: false }];
			case 'POST /api/compare':
				compare.asked.push([body.first, body.second]);
				if (compare.refuses) return [409, { error: { message: 'No room.', spark_edge_code: compare.refuses } }];
				if (live().models.data.some((item) => item.id === body.second && item.status.value === 'loaded')) return [200, { ok: true }];
				load(body.second, true);
				pair = body.second;
				return [200, { ok: true }];
			case 'DELETE /api/compare': {
				const second = pair ?? '';
				pair = null;
				if (second) setRuntime(second, { value: 'unloaded' });
				return [200, { ok: true, unloaded: second }];
			}
			case 'POST /api/test/plan':
				plan = body ?? {};
				return [200, { ok: true }];
			case 'POST /api/test/load-time':
				loadMs = body?.ms ?? 700;
				return [200, { ok: true }];
			case 'GET /api/model-template':
				return [200, { source: 'model', path: libraryModel(param('model'))?.path ?? '', template: '{%- for message in messages %}\n<|im_start|>{{ message.role }}\n{{ message.content }}<|im_end|>\n{%- endfor %}' }];
			case 'GET /api/engines':
				return [200, { installed: [{ id: 'cpu-avx2', backend: 'cpu' }], active: 'cpu-avx2' }];

			case 'GET /api/downloads':
				return [200, jobs()];
			case 'POST /api/downloads': {
				if (!downloadSettings.huggingface) return [400, off()];
				const url = String(body?.url ?? '');
				if (!/^https:\/\/huggingface\.co\/.+\.gguf$/i.test(url)) return [400, { error: 'Paste a Hugging Face link to a GGUF file.' }];
				const filename = url.split('/').pop();
				const here = live().library.models.find((model) => model.path.endsWith(`/${filename}`));
				if (here) return [200, { ...jobs(), here: here.path }];
				const job = { id: `job-${nextJob++}`, url, extra_urls: Array.isArray(body?.extra_urls) ? body.extra_urls : [], filename, quant: '', status: 'downloading', downloaded_bytes: 9.8 * GB, total_bytes: 15.7 * GB, verified_bytes: 0, bytes_per_second: 48 * MB, verify: '', error: '', path: '', created_at: Math.floor(Date.now() / 1000), completed_at: null };
				return [200, publishDownloads((list) => [...list, job])];
			}
			case 'POST /api/library/parts':
				return [200, { searching: 0 }];
			case 'POST /api/downloads/part': {
				const model = libraryModel(body?.model);
				if (!model?.part) return [400, { error: 'Spark Edge has no part to add to this model.' }];
				const job = { id: `job-${nextJob++}`, url: 'https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/main/mmproj-gemma-4-E2B-it-Q8_0.gguf', extra_urls: [], filename: 'mmproj-gemma-4-E2B-it-Q8_0.gguf', quant: 'Q8_0', status: 'downloading', downloaded_bytes: 100 * MB, total_bytes: model.part.size_bytes, verified_bytes: 0, bytes_per_second: 48 * MB, verify: '', error: '', path: '', part_of: model.path, adds: { vision: model.part.vision, audio: model.part.audio }, created_at: Math.floor(Date.now() / 1000), completed_at: null };
				return [200, publishDownloads((list) => [...list, job])];
			}
			case 'POST /api/downloads/pause':
				return [200, publishDownloads((list) => list.map((job) => (job.id === body?.id ? { ...job, status: 'paused', bytes_per_second: 0 } : job)))];
			case 'POST /api/downloads/resume':
				return [200, publishDownloads((list) => list.map((job) => (job.id === body?.id ? { ...job, status: 'downloading', bytes_per_second: 48 * MB, error: '' } : job)))];
			case 'POST /api/downloads/remove':
				return [200, publishDownloads((list) => list.filter((job) => job.id !== body?.id))];
			case 'GET /api/downloads/search': {
				if (!downloadSettings.huggingface) return [400, off()];
				const q = param('q').toLowerCase();
				const models = Object.values(catalogs)
					.filter((item) => item.repo.toLowerCase().includes(q))
					.map((item) => ({ id: item.repo, downloads: item.downloads, likes: item.likes, pipeline_tag: item.pipeline_tag, tags: ['gguf'] }));
				return [200, { models }];
			}
			case 'GET /api/test/catalogs-asked':
				return [200, asked];
			case 'GET /api/downloads/catalog':
				if (!downloadSettings.huggingface) return [400, off()];
				asked.push(param('repo'));
				return catalogs[param('repo')] || wizardCatalogs[param('repo')] ? [200, catalogs[param('repo')] ?? wizardCatalogs[param('repo')]] : [400, { error: 'The repository was not found.' }];
			case 'GET /api/downloads/settings':
				return [200, downloadSettings];
			case 'POST /api/downloads/settings':
				for (const key of ['verify', 'huggingface']) if (typeof body?.[key] === 'boolean') downloadSettings[key] = body[key];
				if (typeof body?.directory === 'string') Object.assign(downloadSettings, { directory: body.directory || downloadSettings.default_directory, custom_directory: Boolean(body.directory) });
				return [200, downloadSettings];
			case 'POST /api/downloads/account':
				if (!/^hf_[A-Za-z0-9]{20,200}$/.test(String(body?.token ?? ''))) return [400, { error: 'This does not look like a Hugging Face token. It starts with hf_.' }];
				downloadSettings.account = { connected: true, name: 'test-user' };
				return [200, downloadSettings];
			case 'DELETE /api/downloads/account':
				downloadSettings.account = { connected: false, name: '' };
				return [200, downloadSettings];

			case 'GET /api/model-folders':
				return [200, { folders }];
			case 'POST /api/model-folders': {
				const path = String(body?.path ?? '');
				if (path === 'E:/Broken') return [400, { error: 'The folder could not be read.' }];
				// A folder that is in the list is scanned again, and is not added a second time.
				const known = folders.find((folder) => folder.path === path);
				if (known) return [200, { ok: true, path, models: known.models, listed: true }];
				if (path === 'E:/Empty') return [200, { ok: true, path, models: 0 }];
				folders = [...folders, { path, primary: false, exists: true, models: 1, size_bytes: 2 * GB }];
				config = { ...config, extra_model_directories: [...config.extra_model_directories, path] };
				return [200, { ok: true, path, models: 1 }];
			}
			case 'DELETE /api/model-folders':
				folders = folders.filter((folder) => folder.path !== param('path'));
				return [200, { ok: true }];
			case 'GET /api/storage':
				return [200, { models_bytes: 26.5 * GB, models: 3, prompt_cache_bytes: promptCacheBytes, prompt_cache_entries: promptCacheBytes > 0 ? 12 : 0, conversations_bytes: 48 * 1024 * 1024, drive: { path: 'C:\\', capacity_bytes: 512 * GB, free_bytes: 380 * GB } }];
			case 'GET /api/config':
				return [200, config];
			case 'POST /api/config': {
				const state = live();
				if (body?.revision !== undefined && body.revision !== state.status.revision) return [409, { error: 'Settings changed in another window. Reload them before saving.' }];
				const { revision: _revision, ...patch } = body ?? {};
				config = { ...config, ...patch };
				state.status = { ...state.status, revision: state.status.revision + 1, pending: true, config };
				publish('status');
				return [200, { ok: true, port: 8080, status: state.status }];
			}
			case 'GET /api/prompt-disk-cache':
				return [200, { folder: 'C:/Data/prompt-cache', used_mib: Math.round(promptCacheBytes / MB), entries: promptCacheBytes > 0 ? 12 : 0 }];
			case 'POST /api/prompt-disk-cache/clear':
				promptCacheBytes = 0;
				return [200, { folder: 'C:/Data/prompt-cache', used_mib: 0, entries: 0 }];

			// Test controls: what the next file or folder picker returns.
			case 'POST /api/test/browse':
				browse = body ?? { cancelled: true };
				return [200, browse];
		}
		return undefined;
	}

	return {
		reset,
		handle,
		config: () => config,
		status: (id) => live().models.data.find((item) => item.id === id)?.status.value,
		load: (id) => {
			if (!libraryModel(id)) return false;
			load(id);
			return true;
		}
	};
}
