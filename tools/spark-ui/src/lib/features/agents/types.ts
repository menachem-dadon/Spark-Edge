// Shapes of the agent connections of the manager (/api/connections).

export type AgentSupport = 'supported' | 'experimental' | 'export' | 'manual';

export interface Agent {
	id: string;
	name: string;
	installed: boolean;
	executable: string;
	version: string;
	// export: Spark Edge prepares a settings file. manual: the user types the address and the model.
	support: AgentSupport;
	launch_supported: boolean;
	version_two: boolean;
	// The agent works in a project folder.
	project: boolean;
	protocol: 'chat' | 'responses' | 'messages';
	// The editor of an extension, such as "VS Code".
	host: string | null;
	install_url: string;
	setup_url?: string;
	detection?: 'installed' | 'missing' | 'incomplete';
	installations?: { source: string; path: string; version: string }[];
	selected_path?: string;
	manual_detection_only?: boolean;
}

export interface SavedConnection {
	id: string;
	connector: string;
	model_id: string;
	project_dir: string;
	launch_arguments?: string;
	include_favorites?: boolean;
	experimental?: boolean;
	last_launch_ms?: number | null;
	// The program still has an earlier address of Spark Edge.
	outdated?: boolean;
}

export interface AgentList {
	connectors: Agent[];
	connections: SavedConnection[];
	api_base_url: string;
}

export interface ConnectionInput {
	id?: string;
	connector: string;
	model_id: string;
	project_dir?: string;
	launch_arguments?: string;
	include_favorites?: boolean;
	experimental?: boolean;
}

// What saving would do: the settings files, and what to know before it (a fixed code for each note).
export interface ConnectionPreview {
	files: { name: string; content: string }[];
	arguments: string[];
	notes: string[];
	launch_supported: boolean;
	// The settings file of the other program that gets changed, or empty.
	settings_file: string;
}

export type ConnectionTest = { ok: true; ms: number; tool_called: boolean } | { ok: false; ms: number; cancelled?: boolean; error?: { code: string; message: string } };
