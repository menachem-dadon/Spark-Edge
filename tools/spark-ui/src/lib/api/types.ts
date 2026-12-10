// Shapes of the manager answers that the UI reads. Fields the UI does not use are left out.

export type ServerPhase = 'ready' | 'starting' | 'stopped' | 'exited';

export interface ManagerStatus {
	running: boolean;
	server_ready: boolean;
	phase: ServerPhase;
	port: number;
	manager_port: number;
	revision: number;
	pending: boolean;
	active_requests: number;
	engine: string;
	last_error: string;
	configuration_warning: string;
	power?: { on_battery: boolean; saving_on_battery: boolean; saving: boolean };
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
	status: { value: RuntimeStatus; failed?: boolean; exit_code?: number; progress?: LoadProgress };
	sparkmoe?: { favorite: boolean; is_default: boolean; last_loaded: boolean };
}

export interface ModelMetadata {
	architecture?: string | null;
	expert_count?: number | null;
	expert_used_count?: number | null;
	context_length?: number | null;
	expert_bytes?: number;
	resident_bytes?: number;
	streamed_bytes?: number;
	supports_tools?: boolean | null;
	supports_reasoning?: boolean | null;
}

export interface LibraryModel {
	id: string;
	display_name: string;
	path: string;
	size_bytes: number;
	favorite: boolean;
	available: boolean;
	missing: boolean;
	draft_only: boolean;
	error?: string;
	metadata?: ModelMetadata;
}

export interface LibraryState {
	models: LibraryModel[];
	revision: number;
	catalog_revision: number;
}

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'failed' | 'completed';

export interface DownloadJob {
	id: string;
	url: string;
	filename: string;
	status: DownloadStatus;
	downloaded_bytes: number;
	total_bytes: number;
	error: string;
	path: string;
}

export interface DownloadsState {
	jobs: DownloadJob[];
	directory: string;
}

export interface PagingMetrics {
	enabled: boolean;
	process_rss_bytes: number;
	cache_hit_rate: number;
	cache_committed_bytes: number;
	cache_limit_bytes: number;
	resident_experts: number;
	bytes_read: number;
}

export interface ModelMetrics {
	generating: boolean;
	tokens_per_second: number;
	prompt_tokens_per_second: number;
	drive_bytes_per_second: number;
	engine: boolean;
	paging: PagingMetrics | null;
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
}

export type ApplicationPatch = Partial<Omit<ApplicationSettings, 'revision'>> & { revision: number };
