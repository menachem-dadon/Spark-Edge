// Shapes of the manager answers that the UI reads. Fields the UI does not use are left out.
import type { MakerSampling, SamplingValues } from '$lib/features/sampling/values';

// backoff: it crashed and starts again in a moment. safe_mode: it crashed three times and waits for the user. draining: a stop waits for the running requests.
export type ServerPhase = 'ready' | 'starting' | 'stopped' | 'exited' | 'backoff' | 'safe_mode' | 'draining';

export interface ManagerStatus {
	running: boolean;
	server_ready: boolean;
	phase: ServerPhase;
	port: number;
	manager_port: number;
	revision: number;
	pending: boolean;
	active_requests: number;
	// When the model server started (Unix milliseconds).
	started_at_ms?: number;
	engine: string;
	log_session?: string;
	last_error: string;
	// Crashes of the model server in the last ten minutes.
	crash_count?: number;
	last_crash_at?: number | null;
	draining?: { action: 'stop' | 'restart' | 'exit'; deadline_ms: number } | null;
	// The model whose load failed last, until the next action on models.
	last_failure?: string;
	// The model that loads again after a restart.
	reloading?: string;
	configuration_warning: string;
	power?: { on_battery: boolean; saving_on_battery: boolean; saving: boolean };
	config?: RouterConfig;
}

export type LoadStage = 'text_model' | 'spec_model' | 'mmproj_model';

export interface LoadProgress {
	stages?: LoadStage[];
	current: LoadStage;
	value: number;
}

export type RuntimeStatus = 'loaded' | 'loading' | 'unloaded' | 'sleeping' | 'downloading' | 'incomplete';

export interface RuntimeModel {
	id: string;
	name?: string;
	// load: how much of the whole load is done, 0 to 1, with the steps after the weights.
	status: { value: RuntimeStatus; failed?: boolean; exit_code?: number; progress?: LoadProgress; load?: number; elapsed_s?: number; left_s?: number };
	sparkmoe?: { favorite: boolean; is_default: boolean; last_loaded: boolean; failure?: LoadFailure; crashes?: ModelCrashes; careful?: boolean };
}

// Crashes of a model in the last ten minutes. safe_mode: it does not load by itself any more. known_good: there are earlier settings that worked.
export interface ModelCrashes {
	count: number;
	safe_mode: boolean;
	at_ms: number;
	exit_code: number;
	known_good: boolean;
}

// Why the last load of a model failed, read from the lines of its process in the session log.
export interface LoadFailure {
	code: 'architecture' | 'memory' | 'file' | 'setting' | 'other';
	// The model type for "architecture", the setting for "setting".
	detail?: string;
	text: string;
	lines: string[];
	exit_code?: number;
	at_ms?: number;
	// The process ended after the model was loaded.
	crashed?: boolean;
}

export interface ModelMetadata {
	architecture?: string | null;
	name?: string | null;
	expert_count?: number | null;
	expert_used_count?: number | null;
	context_length?: number | null;
	block_count?: number | null;
	expert_bytes?: number;
	resident_bytes?: number;
	streamed_bytes?: number;
	// The part of resident_bytes that is a table: a word reads one row of it.
	table_bytes?: number;
	// Weights counted from the tensors: the model itself, its experts, and the ones each token uses.
	params?: number;
	expert_params?: number;
	active_params?: number;
	// Not part of the counts above: the per-layer embedding table (PLE) and the MTP layers.
	ple_params?: number;
	mtp_params?: number;
	has_chat_template?: boolean;
	supports_tools?: boolean | null;
	supports_reasoning?: boolean | null;
	supports_mtp?: boolean;
	// From the GGUF general.* keys, when the file has them.
	basename?: string | null;
	size_label?: string | null;
	finetune?: string | null;
	version?: string | null;
	organization?: string | null;
	// The quantization, from the file name or from general.file_type.
	quant?: string | null;
	// The owner of the Hugging Face repository the file came from.
	repo_owner?: string;
	// The owner of the original model, from the model card, when the file was downloaded in the app.
	maker?: string;
	source_relation?: 'quantized' | 'finetune' | 'adapter' | 'merge';
	// The repository the file came from, and the model that it is another version of.
	source_repo?: string;
	source_base?: string;
	vocab_type?: string | null;
	vocab_size?: number | null;
	// The sampling values in the file. The engine uses them when a request does not name others.
	sampling?: SamplingValues;
}

// What a permanent deletion takes from the drive. kept: files of the model that stay, because another model uses them.
export interface ModelDeletion {
	files: { path: string; size_bytes: number }[];
	size_bytes: number;
	kept: string[];
}

export interface ModelNeed {
	// What every word needs, always in memory, and the experts of the model.
	resident_bytes: number;
	expert_bytes: number;
	context_bytes: number;
	work_bytes: number;
	// The smallest part of the experts that has to be in memory.
	cache_bytes: number;
	table_bytes: number;
	// The conversation and the work memory were measured on this computer.
	measured: boolean;
	// The read speed of the drive of the model, when it is known.
	drive_bytes_per_second?: number | null;
}

export interface LibraryModel {
	id: string;
	display_name: string;
	// The name the manager made from the metadata; display_name is this name unless the user gave another one.
	auto_name?: string;
	// The writing speed of the model, an average of the newest requests that the manager keeps in the settings.
	speed?: { tokens_per_second: number; samples: number; updated_ms: number };
	name_custom?: boolean;
	// A download saved the image of the maker next to the file (GET /api/model-maker-image).
	maker_image?: boolean;
	user_image?: string;
	path: string;
	files?: string[];
	size_bytes: number;
	favorite: boolean;
	available: boolean;
	missing: boolean;
	// The folder or the drive of the file is not there; the model waits for it instead of leaving the library.
	folder_missing?: boolean;
	draft_only: boolean;
	// A model that compares texts and cannot chat. Empty for every other model.
	purpose?: '' | 'embedding' | 'rerank';
	// The projector next to the model, when there is one, and what it adds: vision, sound or both.
	mmproj?: string;
	projector?: { vision: boolean; audio: boolean };
	// A file on Hugging Face that lets this model see or hear, when it is here without one.
	part?: { size_bytes: number; vision: boolean; audio: boolean };
	// The sampling values that the maker recommends. Null: none are known.
	sampling?: MakerSampling | null;
	mtp_model?: string;
	// When a request used the model last, when it was loaded last, and when its files came to this computer (Unix milliseconds).
	// 0: not yet.
	last_used?: number;
	last_loaded?: number;
	added_ms?: number;
	// What the model asks for in memory, with a conversation of 8,000 tokens.
	need?: ModelNeed;
	// What a model that reads from the SSD held when it wrote last.
	memory?: { bytes: number; cache_bytes: number };
	error?: string;
	metadata?: ModelMetadata;
}

export interface LibraryState {
	models: LibraryModel[];
	revision: number;
	catalog_revision: number;
	// The last removal of models whose file was deleted, and whether the default or the helper model was reset.
	removed_notice?: { at_ms?: number; models?: string[]; default?: boolean; helper?: boolean };
}

// What Windows asked Spark Edge to open, behind the token of the address #/open/<token>.
export type FileProblem = 'missing' | 'projector' | 'unreadable';

export interface OpenedFile {
	kind: 'file';
	path: string;
	filename: string;
	problem: FileProblem | null;
	error?: string;
	// The id in the library, when the file is there already.
	known?: string | null;
	model?: LibraryModel;
}

export type OpenedRequest =
	| OpenedFile
	| { kind: 'model'; id: string; known: boolean }
	| { kind: 'added'; path: string; filename: string; problem: FileProblem | null; error?: string; id?: string };

export type DownloadStatus = 'queued' | 'downloading' | 'verifying' | 'paused' | 'failed' | 'completed';

// The SHA-256 check after a download: passed, failed, skipped (turned off) or unavailable (Hugging Face lists no hash).
export type DownloadVerify = '' | 'passed' | 'failed' | 'skipped' | 'unavailable';

export interface DownloadJob {
	id: string;
	url: string;
	filename: string;
	quant?: string;
	status: DownloadStatus;
	downloaded_bytes: number;
	total_bytes: number;
	verified_bytes?: number;
	bytes_per_second?: number;
	verify?: DownloadVerify;
	error: string;
	// access-account: the model needs approval and no account is connected; access-terms: the account has no access yet.
	error_code?: string;
	path: string;
	// Unix seconds.
	created_at?: number;
	completed_at?: number | null;
	// The path of the model that this file joins, and what it adds to it.
	part_of?: string;
	adds?: { vision: boolean; audio: boolean };
}

export interface DownloadsState {
	jobs: DownloadJob[];
	directory: string;
	// The answer to a download of a file that is here from an earlier one: its path. Nothing downloads.
	here?: string;
}

export interface PagingMetrics {
	enabled: boolean;
	process_rss_bytes: number;
	cache_hit_rate: number;
	cache_committed_bytes: number;
	cache_limit_bytes: number;
	resident_experts: number;
	bytes_read: number;
	// The experts of the layer that ran last, one digit each: 0 only on the drive, 1 in memory, 2 just read from the drive.
	experts?: { layer: number; count: number; states: string } | null;
}

export interface ModelMetrics {
	generating: boolean;
	// The model writes an answer now, after it read the message.
	writing?: boolean;
	tokens_per_second: number;
	prompt_tokens_per_second: number;
	drive_bytes_per_second: number;
	engine: boolean;
	paging: PagingMetrics | null;
}

// Whether the second model of a comparison has room next to the first one. fits: the memory of Windows stays free too.
// tight: it loads, but the computer may slow down. none: missing_mib is what has to be freed.
export interface CompareFit {
	fit: 'fits' | 'tight' | 'none';
	loaded: boolean;
	pair: boolean;
	size_mib: number;
	free_mib: number;
	missing_mib: number;
	estimate: boolean;
}

// A speech model that Spark Edge offers. languages: empty for a model that knows many.
export interface VoiceModel {
	id: string;
	name: string;
	languages: string[];
	size_bytes: number;
	installed: boolean;
	downloading: boolean;
	downloaded_bytes: number;
	// Why the last download stopped, such as "voice-network".
	error: string;
	credit: string;
	license: string;
	page: string;
}

export interface VoiceState {
	// False in a build without speech recognition.
	available: boolean;
	// The speech model in the memory now, or nothing.
	loaded: string;
	models: VoiceModel[];
}

export interface LiveMetrics {
	models: Record<string, ModelMetrics>;
	memory: { total_bytes: number; available_bytes: number };
}

export interface UiPreferences {
	revision: number;
	values: Record<string, unknown>;
}

export interface ApplicationSettings {
	revision: number;
	locale?: 'he' | 'en';
	background_mode?: boolean;
	launch_at_login?: boolean;
	power_saving_on_battery?: boolean;
	default_model?: string;
	last_loaded_model?: string;
	keepalive_seconds?: number;
	// "high" runs the engine above the normal priority of Windows.
	process_priority?: 'normal' | 'high';
	// MiB that the memory plan leaves to Windows. 0 is automatic: memory_reserve_auto_mib.
	memory_reserve_mib?: number;
	memory_reserve_auto_mib?: number;
	backup_enabled?: boolean;
	backup_directory?: string;
	log_retention_days?: 3 | 7 | 30;
	// How much of the drive the logs take together, and the least serious events that they keep.
	log_total_mib?: 50 | 200 | 1000;
	log_level?: LogEventLevel;
	// Days that a deleted conversation stays in the recycle bin. 0 keeps it until the user deletes it.
	trash_days?: TrashDays;
	// Developer: the log also keeps what was written and answered. The diagnostics bundle leaves it out.
	log_content?: boolean;
	// When that ends by itself.
	log_content_until_ms?: number;
	update_check?: boolean;
	// Windows tells when a download, a load or an agent ended while the user works in another program.
	notifications?: boolean;
	// The shortcut of the small window for a quick question, such as "Ctrl+Shift+Space". Empty turns it off.
	quick_ask_keys?: string;
	// taken: another program has the shortcut. unavailable: Spark Edge has no icon next to the clock, so nothing listens.
	quick_ask_state?: 'ready' | 'off' | 'taken' | 'unavailable';
	// The old port of the application after the move to the new one, until the window showed the notice. 0 closes it.
	port_notice?: number;
	backup_status?: BackupStatus;
	copy_status?: CopyStatus;
	update_status?: UpdateStatus;
}

export type TrashDays = 0 | 7 | 30 | 90;

// The copy of all the conversations from before wave UI-11. Without a folder there was nothing to copy.
export interface CopyStatus {
	done: boolean;
	folder: string;
	error: string;
}

// What the daily backup of the conversations did last. Times are Unix milliseconds.
export interface BackupStatus {
	last_ms: number;
	file: string;
	error: string;
	running: boolean;
}

// The last check for a new version of Spark Edge.
export interface UpdateStatus {
	checked_ms: number;
	current: string;
	latest: string;
	available: boolean;
	url: string;
	error: string;
}

type ApplicationValues = Omit<ApplicationSettings, 'revision' | 'memory_reserve_auto_mib' | 'backup_status' | 'copy_status' | 'update_status' | 'quick_ask_state'>;
export type ApplicationPatch = Partial<ApplicationValues> & { revision: number };

// GET /api/hardware: what Spark Edge found in the computer (L-04, first version).
export interface HardwareGpu {
	name: string;
	vendor: 'nvidia' | 'amd' | 'intel' | 'qualcomm' | 'other';
	dedicated_mib: number;
	shared_mib: number;
	integrated: boolean;
}

export interface DriveSpeed {
	bytes_per_second: number;
	measured_ms: number;
	// A model file of the library, or a test file that was deleted after.
	source: 'model' | 'test-file';
	bytes: number;
	elapsed_ms: number;
}

export interface Hardware {
	cpu: { name: string; cores: number; threads: number; performance_cores: number; efficiency_cores: number; isa: string[] };
	memory: { total_mib: number; available_mib: number };
	gpus: HardwareGpu[];
	os: { name: string; version: string; build: number };
	drive: { root: string; kind: 'nvme' | 'ssd' | 'hdd' | 'unknown'; bus: string; model: string; total_bytes: number; free_bytes: number; folder: string; speed: DriveSpeed | null };
	engine_backend: string;
	gpu_in_use: boolean;
}

// GET /api/engines: the built-in engine, the installed packages and, after a check, the ones on GitHub.
export interface EnginePackage {
	id: string;
	backend: string;
	// The engine can run on this computer: CPU always, CUDA with NVIDIA, Vulkan with any graphics card.
	fits: boolean;
	bytes?: number;
	release?: string;
}

export interface EnginesState {
	installed: EnginePackage[];
	available?: EnginePackage[];
	checked_ms?: number;
	// The engine that runs now. Empty is the built-in CPU engine.
	active: string;
	choice: 'auto' | 'manual';
	// The engine that the automatic choice runs.
	automatic: string;
	bundled: { backend: 'cpu'; commit: string; variant: string };
	application_version: string;
}

export interface AboutInfo {
	version: string;
	engine_commit: string;
	variant: string;
	licenses: string | null;
}

// POST /api/settings/import: what a settings file would change. Values of keys never come back.
export interface SettingsChange {
	group: 'application' | 'server' | 'models' | 'profiles' | 'ui' | 'downloads' | 'mcp' | 'keys';
	key: string;
	from: unknown;
	to: unknown;
}

export interface SettingsPreview {
	token: string;
	name: string;
	created: string;
	changes: SettingsChange[];
	skipped: { group: string; key: string; reason: string }[];
	secrets: boolean;
	restart: boolean;
}

// GET /api/model-profile: the saved settings of one model, and the plan the manager works out for them.
export type PagingMode = 'auto' | 'explicit' | 'os' | 'off';
// A level of the chat template itself has its own name.
export type ReasoningLevel = 'default' | 'off' | 'low' | 'medium' | 'high' | 'max' | (string & {});

export interface ModelProfile {
	context_mode: 'auto' | 'manual';
	memory_mode: 'auto' | 'manual';
	gpu_layers: number;
	gpu_expert_cache_mib: number;
	worker_engine: string;
	mode: PagingMode;
	cache: number;
	// "auto" plans the size of the expert cache, "fixed" loads exactly the size in cache. Empty, as in older profiles, follows memory_mode.
	cache_mode: '' | 'auto' | 'fixed';
	ple_cache_mib: number;
	slots: number;
	io_threads: number;
	io_mode: 'buffered' | 'direct';
	cache_policy: 'hybrid' | 'lru';
	overlap: 'on' | 'off';
	prefetch: 'off' | 'temporal';
	dense_residency: 'auto' | 'mmap' | 'resident' | 'locked';
	paged_layers: number;
	inference_threads: number;
	cpu_repack: 'auto' | 'on' | 'off';
	ctx_size: number;
	batch_size: number;
	ubatch_size: number;
	parallel: number;
	ctx_checkpoints: number;
	cache_ram_mib: number;
	cache_reuse: number;
	cache_type_k: string;
	cache_type_v: string;
	context_shift: boolean;
	reasoning: ReasoningLevel;
	chat_reasoning?: import('$lib/features/chat/reasoning').ReasoningProfile;
	knowledge_cutoff?: string;
	// Whether the chat adds the time and its short instructions. "auto": not for very small models.
	chat_context?: 'auto' | 'on' | 'off';
	speculative_types: string;
	mtp_enabled: boolean;
	mtp_model: string;
	chat_template_file: string;
	mtp_cache_mib: number;
	mtp_draft_tokens: number;
	mtp_min_tokens: number;
	mtp_p_min: number;
	mtp_threads: number;
	mtp_backend_sampling: boolean;
	ngram_options: Record<string, number>;
	vision: boolean;
	image_max_tokens: number;
}

export interface ModelRecommendation {
	ctx_size: number;
	// The expert cache of the next load: the planned size, or the fixed one that the user chose.
	cache_mib: number;
	// The planned size now, the sizes that the user can choose (they do not depend on the free memory), and the memory that is free for experts now.
	cache_recommended_mib: number;
	cache_min_mib: number;
	cache_max_mib: number;
	cache_room_mib: number;
	resident_mib: number;
	expert_mib: number;
	expert_floor_mib?: number;
	estimated_kv_mib: number;
	compute_mib?: number;
	memory_budget_mib: number;
	fits_in_ram: boolean;
	memory_fit: 'limited' | 'measured' | 'estimated';
	memory_source?: 'measured' | 'estimated';
	reason?: string;
	supports_reasoning: boolean | null;
	supports_mtp: boolean;
	supports_vision: boolean;
	projector_mib: number;
	total_ram_mib?: number;
	available_ram_mib?: number;
	agent_ready?: boolean;
}

// A file that can guess tokens for a model: an MTP file, a smaller model with the same vocabulary, or an EAGLE-3 or DFlash
// family file. kind is the speculative decoding type it runs with ("draft-mtp", "draft-simple", "draft-dspark" ...).
export interface DraftFile {
	path: string;
	name: string;
	file: string;
	kind: string;
	size_bytes: number;
}

// What the speculative decoding menu of a model can offer (wave UI-8.4).
export interface SpeculationOptions {
	// The types the engine of the model knows; empty when the manager cannot tell.
	engine_types: string[];
	// The model file has MTP layers of its own.
	mtp_builtin: boolean;
	drafts: DraftFile[];
}

export interface ModelProfileState {
	model: string;
	is_override: boolean;
	profile: ModelProfile;
	// The settings of this model when nobody changed them. An older manager does not say.
	defaults?: ModelProfile;
	revision: number;
	recommendation: ModelRecommendation;
	speculation?: SpeculationOptions;
	// What the chat template of the model can do with thinking, as the engine says it in /props. null when it cannot be read.
	thinking?: Record<string, unknown> | null;
	applied_profile: ModelProfile | null;
	// The engine got other settings when the model was loaded, so the saved ones wait for the next load.
	pending: boolean;
	// What brings back the settings that the model was loaded with.
	pending_changes?: Partial<ModelProfile>;
	// The settings that a running model takes only when it loads again. The others work at once, or nothing uses them now.
	reload_keys?: (keyof ModelProfile)[];
}

export interface DownloadSettings {
	verify: boolean;
	huggingface: boolean;
	directory: string;
	default_directory: string;
	custom_directory: boolean;
	account: { connected: boolean; name: string };
}

export interface SearchModel {
	id: string;
	downloads: number;
	likes: number;
	pipeline_tag: string;
	tags: string[];
}

export interface CatalogFile {
	name: string;
	url: string;
	size_bytes: number;
	parts: number;
	quant: string;
	sha256: string;
}

export interface Catalog {
	repo: string;
	revision: string;
	files: CatalogFile[];
	projectors: CatalogPart[];
	// Separate MTP files of the model, which make writing faster (speculative decoding).
	mtp_files?: CatalogPart[];
	model_card_url: string;
	gated: boolean;
	// Whether this computer may download it: open (no approval needed), ok, account (connect an account), terms (accept the terms), unknown.
	access?: 'open' | 'ok' | 'account' | 'terms' | 'unknown';
	downloads: number;
	likes: number;
	pipeline_tag: string;
	architecture: string;
	params: number | null;
	// The model that the files are another version of: "Qwen/Qwen3-4B". Empty for a model of its own.
	base_model?: string;
	context_length: number | null;
	supports_tools: boolean | null;
	supports_reasoning?: boolean | null;
	supports_vision: boolean;
	supports_audio?: boolean;
	moe: boolean;
	active_params: number | null;
}

// A file that downloads next to the model: a vision projector (mmproj) or an MTP file.
export interface CatalogPart {
	name: string;
	url: string;
	size_bytes: number;
	quant?: string;
}

export interface ModelFolder {
	path: string;
	primary: boolean;
	exists: boolean;
	models: number;
	size_bytes: number;
}

export interface StorageUsage {
	models_bytes: number;
	models: number;
	prompt_cache_bytes: number;
	prompt_cache_entries: number;
	// Conversations are stored by the manager from wave UI-4.
	conversations_bytes: number | null;
	drive: { path: string; capacity_bytes: number; free_bytes: number } | null;
}

export interface ModelTemplate {
	source: 'model' | 'file';
	path: string;
	template: string;
}

export interface RouterConfig {
	model_directory: string;
	extra_model_directories: string[];
	// The internal port of the model server. 0 means that Spark Edge finds a free one.
	port: number;
	// The port of Spark Edge and its API.
	manager_port: number;
	models_max: number;
	models_autoload: boolean;
	background_model: string;
	prompt_disk_cache: boolean;
	prompt_disk_cache_gib: number;
}

// Who sent a request: the chat of the app, its background work (helper), the model of a chat that reads its answer ahead (prepare),
// a connected agent or another program.
export interface RequestSource {
	kind: 'chat' | 'helper' | 'prepare' | 'agent' | 'api';
	id: string;
	name: string;
	// It came from another computer of the network.
	network: boolean;
}

export type RequestState = 'queued' | 'loading' | 'reading' | 'writing' | 'done' | 'stopped' | 'error';

// One generation request: when, how long and how many tokens. Never its text.
export interface RequestRow {
	id: number;
	started_ms: number;
	state: RequestState;
	source: RequestSource;
	protocol: string;
	model: string;
	conversation: string;
	stream: boolean;
	queue_ms: number;
	load_ms: number;
	prompt_ms: number;
	generation_ms: number;
	duration_ms: number;
	input_tokens: number;
	cached_tokens: number;
	processed_tokens: number;
	output_tokens: number;
	tokens_per_second: number | null;
	tool_calls: number;
	drive_bytes: number | null;
	// A code of errors.json, or empty.
	error: string;
	// The id that the program got in the X-Request-Id header, and that the events of the request have.
	request_id?: string;
}

// The live topic: the running requests, who is connected, and a revision that grows when the list changes.
export interface RequestsLive {
	revision: number;
	today: number;
	active: RequestRow[];
	connected: { source: RequestSource; request: number | null; last_ms: number }[];
}

// Five minutes of one model, a value every step_ms. null where nothing was measured.
export interface ActivitySeries {
	write: (number | null)[];
	read: (number | null)[];
	drive: (number | null)[];
	hits: (number | null)[];
	lookups: (number | null)[];
	wait_ms: (number | null)[];
	busy_ms: (number | null)[];
}

export interface ActivityLive {
	step_ms: number;
	points: number;
	end_ms: number;
	models: Record<string, ActivitySeries>;
}

export type LogEventLevel = 'error' | 'warn' | 'info' | 'debug' | 'trace';

// One line of the event log. The other fields depend on the event, such as "exit_code".
export interface LogEvent {
	ts: string;
	lvl: LogEventLevel;
	cmp: string;
	evt: string;
	msg?: string;
	rid?: string;
	model?: string;
	[field: string]: unknown;
}

export interface LogEvents {
	revision: number;
	// The newest first. complete is false when there are more.
	events: LogEvent[];
	complete: boolean;
}

export interface LogSession {
	name: string;
	size: number;
	current: boolean;
}

export interface LogPart {
	session: string;
	content: string;
	offset: number;
	next_offset: number;
	total_size: number;
	truncated: boolean;
}

export interface AccessKey {
	id: string;
	name: string;
	// The start and the end of the key, as the key itself is shown only once.
	hint: string;
	created_ms: number;
	last_used_ms: number | null;
}

export interface AccessState {
	keys: AccessKey[];
	network: { enabled: boolean; listening: boolean; urls: string[] };
}

export interface BrowseResult {
	cancelled: boolean;
	path?: string;
	directory?: string;
}
