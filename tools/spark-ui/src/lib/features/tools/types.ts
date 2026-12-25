// The shapes of /api/mcp and /api/tools: the MCP servers of the user, and the tools a model can use.

export type Permission = 'ask' | 'always' | 'block';

// What a tool does: "read" changes nothing, "files" changes files, "act" acts on the computer or in the name of the
// user, and "unknown" when the server does not say. Everything except "read" counts as a change.
export type ToolKind = 'read' | 'files' | 'act' | 'unknown';

export interface McpTool {
	name: string;
	title: string;
	description: string;
	kind: ToolKind;
	permission: Permission;
	// The parameter whose value shows in the closed row of a call. Empty uses the general setting.
	row_param: string;
}

export interface McpResource {
	uri: string;
	name?: string;
	title?: string;
	description?: string;
	mimeType?: string;
	size?: number;
}

export interface McpTemplate {
	uriTemplate: string;
	name?: string;
	title?: string;
	description?: string;
	mimeType?: string;
}

export interface McpPromptArgument {
	name: string;
	description?: string;
	required?: boolean;
}

export interface McpPrompt {
	name: string;
	title?: string;
	description?: string;
	arguments?: McpPromptArgument[];
}

export type McpStatus = 'off' | 'connecting' | 'connected' | 'error';

export interface McpServer {
	id: string;
	name: string;
	kind: 'stdio' | 'http';
	enabled: boolean;
	revision?: number;
	// kind http. The values of the headers stay on the manager: only their names arrive here.
	url?: string;
	headers?: string[];
	// kind stdio. The same for the variables.
	command?: string;
	directory?: string;
	environment?: string[];
	status: McpStatus;
	// Why it does not answer, and the words of the system or the server.
	reason?: string;
	detail?: string;
	// When the manager last tried to connect (Unix milliseconds).
	attempted?: number;
	info?: { name?: string; title?: string; version?: string; protocol?: string; instructions?: string } | null;
	tools?: McpTool[];
	resources?: McpResource[];
	templates?: McpTemplate[];
	prompts?: McpPrompt[];
}

export interface McpState {
	servers: McpServer[];
}

// What the window sends. A null value keeps the one the manager has.
export interface McpServerInput {
	id?: string;
	name?: string;
	kind?: 'stdio' | 'http';
	enabled?: boolean;
	revision?: number;
	url?: string;
	headers?: Record<string, string | null>;
	command?: string;
	directory?: string;
	environment?: Record<string, string | null>;
	permissions?: Record<string, Permission>;
	row_params?: Record<string, string>;
}

export interface McpLogLine {
	at: number;
	level: string;
	text: string;
}

export type McpTestResult = { ok: true; tools: number; resources: number; templates: number; prompts: number; lines: McpLogLine[] } | { ok: false; reason: string; detail: string; lines: McpLogLine[] };

export interface McpImportResult {
	added: { id: string; name: string }[];
	skipped: { name: string; reason: string; detail: string }[];
}

// One part of a resource or of a prompt message: text, or bytes in base64.
export interface McpContent {
	uri: string;
	mimeType?: string;
	text?: string;
	blob?: string;
}

export interface McpPromptPart {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
	resource?: McpContent;
}

export interface McpPromptMessage {
	role: 'user' | 'assistant';
	content: McpPromptPart | McpPromptPart[];
}

// The definition the model gets, in the OpenAI format.
export interface ToolDefinition {
	type: 'function';
	function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

// "window" tools run in this window (the closed code box and the attached files); "custom" ones are only shown to the model.
export type ToolSource = 'builtin' | 'folder' | 'mcp' | 'window' | 'custom';

export interface ToolEntry {
	name: string;
	source: ToolSource;
	server?: string;
	server_name?: string;
	// The name the server gave it, when the name the model sees had to change.
	tool: string;
	title?: string;
	kind: ToolKind;
	permission: Permission;
	row_param?: string;
	definition: ToolDefinition;
}

export interface ToolList {
	tools: ToolEntry[];
	// default: the user chose no folder, so the tools work in "Spark Edge" in Documents.
	folder: { path: string; exists: boolean; default?: boolean; error: string } | null;
}

export interface StoredFile {
	id: string;
	name: string;
	mime: string;
	size: number;
}

export interface ToolResult {
	text: string;
	error: boolean;
	attachments: StoredFile[];
	milliseconds: number;
}

export interface WorkspaceFile {
	path: string;
	name: string;
	folder: boolean;
	size?: number;
}

export interface WorkspaceFiles {
	folder: string | null;
	default?: boolean;
	files: WorkspaceFile[];
	// The folder has more files than the search reads.
	cut: boolean;
}
