// Typed client for the Spark Edge manager API. The UI is served by the manager, so every path is same-origin.
import type {
	AccessState,
	ApplicationPatch,
	AboutInfo,
	ApplicationSettings,
	BrowseResult,
	Catalog,
	CompareFit,
	DownloadSettings,
	DownloadsState,
	EnginesState,
	Hardware,
	LibraryModel,
	LibraryState,
	LogEventLevel,
	LogEvents,
	LogPart,
	LogSession,
	ManagerStatus,
	ModelDeletion,
	ModelFolder,
	ModelProfile,
	ModelProfileState,
	ModelTemplate,
	OpenedRequest,
	RequestRow,
	RouterConfig,
	SearchModel,
	SettingsPreview,
	StorageUsage,
	UpdateStatus,
	UiPreferences,
	VoiceState
} from './types';
import type { AgentList, ConnectionInput, ConnectionPreview, ConnectionTest, SavedConnection } from '$lib/features/agents/types';
import type { Conversation, ConversationList, ConversationSummary, StoredAttachment } from '$lib/features/chat/types';
import type { Project, ProjectContent, ProjectFields, ProjectFileInput, ProjectList } from '$lib/features/projects/types';
import type { Prompt, PromptInput, PromptList } from '$lib/features/prompts/types';
import type { ModelSampling, SamplingProfile, SamplingState } from '$lib/features/sampling/values';
import type {
	McpContent,
	McpImportResult,
	McpLogLine,
	McpPromptMessage,
	McpServer,
	McpServerInput,
	McpState,
	McpTestResult,
	ToolList,
	ToolResult,
	WorkspaceFiles
} from '$lib/features/tools/types';

export type { ApplicationPatch, ApplicationSettings } from './types';

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		// The Spark Edge error code from errors.json, such as SE-BUSY-EVENTS, or a short code of the route, such as "port-in-use".
		readonly code?: string,
		// Why the manager refused a request about tools, such as "outside" or "timeout" (tool_error in mcp-hub.h).
		readonly reason?: string,
		// The values of an API error, such as the model that holds the slot of SE-BUSY-SWAP.
		readonly details: Record<string, unknown> = {}
	) {
		super(message);
		this.name = 'ApiError';
	}
}

// The manager sends {"error": "text", "code"} for its own routes and {"error": {"message", "spark_edge_code"}} for API errors.
export function errorFromBody(status: number, body: unknown, fallback: string): ApiError {
	if (body && typeof body === 'object' && 'error' in body) {
		const error = (body as { error: unknown }).error;
		const { reason, code } = body as { reason?: unknown; code?: unknown };
		if (typeof error === 'string') return new ApiError(status, error, typeof code === 'string' ? code : undefined, typeof reason === 'string' ? reason : undefined);
		if (error && typeof error === 'object') {
			const detail = error as { message?: unknown; spark_edge_code?: unknown };
			return new ApiError(
				status,
				typeof detail.message === 'string' ? detail.message : fallback,
				typeof detail.spark_edge_code === 'string' ? detail.spark_edge_code : undefined,
				undefined,
				error as Record<string, unknown>
			);
		}
	}
	return new ApiError(status, fallback);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		headers: { 'Content-Type': 'application/json', ...init?.headers }
	});
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) throw errorFromBody(response.status, body, response.statusText);
	if (!body || typeof body !== 'object') throw new ApiError(response.status, 'The manager sent a response that is not JSON.');
	return body as T;
}

const post = <T>(path: string, body: unknown = {}) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });
const remove = <T>(path: string) => request<T>(path, { method: 'DELETE' });
const saveSamplingOf = async (body: object) => (await request<{ profile: ModelSampling | null }>('/api/sampling-profiles/model', { method: 'PUT', body: JSON.stringify(body) })).profile;
const query = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();

const project = (id: string) => '/api/projects/' + encodeURIComponent(id);
const mcp = (id: string) => '/api/mcp/servers/' + encodeURIComponent(id);

export const DRAIN_SECONDS = 30;

export type LibraryPatch = { id: string } & Partial<Pick<LibraryModel, 'display_name' | 'favorite' | 'path'>>;

export const api = {
	getApplication: () => request<ApplicationSettings>('/api/application'),
	setApplication: (patch: ApplicationPatch) => post<ApplicationSettings>('/api/application', patch),
	// Each request opens once.
	takeOpened: (token: string) => post<OpenedRequest>('/api/open/take', { token }),
	getUiPreferences: () => request<UiPreferences>('/api/ui-preferences'),
	// Merges the values into the stored ones. null removes a value. Without a revision, the last writer wins per value.
	setUiPreferences: (values: Record<string, unknown>, revision?: number) => post<UiPreferences>('/api/ui-preferences', revision === undefined ? { values } : { values, revision }),
	getStatus: () => request<ManagerStatus>('/api/status'),
	startServer: () => post<{ ok: boolean }>('/api/start'),
	// A restart applies the saved settings. manager_port is where Spark Edge answers after it, which is new when the port changed.
	// The requests that run now get DRAIN_SECONDS to end; drain ends that wait at once or cancels it.
	restartServer: () => post<{ ok: boolean; manager_port?: number }>('/api/restart', { wait_seconds: DRAIN_SECONDS }),
	stopServer: () => post<{ ok: boolean }>('/api/stop', { wait_seconds: DRAIN_SECONDS }),
	drain: (end: 'now' | 'cancel') => post<{ ok: boolean }>('/api/drain', { [end]: true }),
	// After crashes. careful: without the parts that crash most. known-good: with the last settings that worked, which are saved again.
	recoverModel: (model: string, how: 'careful' | 'known-good') => post<{ ok: boolean }>('/api/models/recover', { model, how }),
	// Ends the whole application, also the icon near the clock.
	shutdown: () => post<{ ok: boolean }>('/api/shutdown'),

	// Who asked the models: the newest requests first. The log of a session is read in parts.
	getRequests: (limit = 200) => request<{ revision: number; requests: RequestRow[] }>('/api/requests?' + query({ limit })),
	resetActivity: () => post<{ ok: boolean; models: string[] }>('/api/activity/reset'),
	getLogSessions: () => request<{ sessions: LogSession[]; directory: string }>('/api/log-sessions'),
	getLog: (session: string, offset?: number) => request<LogPart>('/api/logs?' + query(offset === undefined ? { session } : { session, offset })),
	// The events of the manager, the newest first. An empty filter is left out.
	getLogEvents: (filter: { level?: LogEventLevel; component?: string; model?: string; rid?: string; text?: string; limit?: number }) =>
		request<LogEvents>('/api/logs/events?' + query(Object.fromEntries(Object.entries(filter).filter(([, value]) => value)))),
	// Every counter of the expert cache of a loaded model. Asking does not load a model.
	getPagingCounters: (model: string) => request<Record<string, unknown>>('/sparkmoe/v1/paging?' + query({ model, autoload: 0 })),
	// The settings a loaded model really runs with, and what Spark Edge found in the computer.
	getRuntimeConfig: (model: string) => request<Record<string, unknown>>('/sparkmoe/v1/config?' + query({ model, autoload: 0 })),
	getHardware: () => request<Record<string, unknown>>('/api/recommendation'),
	// The engine's own counters, as text lines.
	getEngineMetrics: async (model: string): Promise<string> => {
		const response = await fetch('/metrics?' + query({ model, autoload: 0 }));
		if (!response.ok) throw new ApiError(response.status, response.statusText);
		return response.text();
	},

	// Access keys and the API for other computers. A key comes back once, when it is made.
	getAccess: () => request<AccessState>('/api/access'),
	createAccessKey: (name: string) => post<{ key: string; id: string; access: AccessState }>('/api/access/keys', { name }),
	removeAccessKey: (id: string) => post<{ access: AccessState }>('/api/access/keys/remove', { id }),
	setNetworkAccess: (enabled: boolean) => post<{ access: AccessState }>('/api/access/network', { enabled }),

	// Agents and other programs that use the models.
	getConnections: () => request<AgentList>('/api/connections'),
	setAgentPath: (connector: string, path: string) => post<{ ok: boolean }>('/api/connections/detect-path', { connector, path }),
	previewConnection: (input: ConnectionInput) => post<ConnectionPreview>('/api/connections/preview', input),
	saveConnection: (input: ConnectionInput) => post<{ connection: SavedConnection }>('/api/connections/configure', input),
	launchConnection: (id: string) => post<{ launched: boolean }>('/api/connections/launch', { id }),
	removeConnection: (id: string) => post<{ removed: boolean }>('/api/connections/remove', { id }),
	// One short question to the model, in the way the agent asks. Aborting stops the model.
	testConnection: (connector: string, model: string, signal?: AbortSignal) =>
		request<ConnectionTest>('/api/connections/test', { method: 'POST', body: JSON.stringify({ connector, model_id: model }), signal }),

	// The model library. Adding a file or folder does not copy it; removing keeps the file on the drive.
	setModelImage: (model: string, v: string, image: Blob | null) => request<LibraryState>('/api/model-image?' + query({ model, v }),
		image ? { method: 'PUT', body: image, headers: { 'Content-Type': 'image/png' } } : { method: 'DELETE' }),
	getLibrary: (rescan = false) => request<LibraryState>(rescan ? '/api/library?rescan=1' : '/api/library'),
	addToLibrary: (path: string) => post<LibraryState>('/api/library', { path }),
	updateLibrary: (patch: LibraryPatch) => request<LibraryState>('/api/library', { method: 'PATCH', body: JSON.stringify(patch) }),
	removeFromLibrary: (id: string) => remove<LibraryState>('/api/library?' + query({ id })),
	// Deletes the files of a model from the drive for good. The first call only says what would be deleted.
	getDeletion: (model: string) => request<ModelDeletion>('/api/library/delete?' + query({ model })),
	deleteModel: (model: string) => post<LibraryState & { deleted_bytes: number }>('/api/library/delete', { model }),
	browseModelFile: (kind: 'model' | 'template' = 'model') => post<BrowseResult>('/api/browse-model-file', { kind }),
	// The folder dialog of Windows. "backup" titles it for the backups of the conversations and opens in their folder.
	browseFolder: (purpose?: 'backup') => post<BrowseResult>('/api/browse-model-directory', purpose ? { purpose } : undefined),
	// Prints a page to a PDF file in the Downloads folder. A long one takes minutes; the signal stops it.
	exportPdf: (name: string, html: string, signal?: AbortSignal) => request<{ path: string; name: string; folder: string }>('/api/export/pdf', { method: 'POST', body: JSON.stringify({ name, html }), signal }),
	reveal: (path: string) => post<{ ok: boolean; opened: boolean }>('/api/reveal', { path }),

	// Settings of one model. Saving keeps them for the next load; applyModel loads the model again with them.
	getModelProfile: (model: string) => request<ModelProfileState>('/api/model-profile?' + query({ model })),
	saveModelProfile: (model: string, profile: Partial<ModelProfile>, revision: number) => post<ModelProfileState>('/api/model-profile', { model, profile, revision }),
	resetModelProfile: (model: string, revision: number) => remove<ModelProfileState>('/api/model-profile?' + query({ model, revision })),
	applyModel: (model: string) => post<ModelProfileState>('/api/model-apply', { model }),
	// replace: the user agreed to stop the answers of the model that holds the slot.
	loadModel: (model: string, replace = false) => post<{ success: boolean }>('/models/load', replace ? { model, replace } : { model }),
	// wait: requests that end now do not refuse the unload, and the error names who still uses the model. stop: the user agreed to end them.
	unloadModel: (model: string, how: { wait?: true; stop?: true } = {}) => post<{ success: boolean }>('/models/unload', { model, ...how }),
	// Two models side by side: whether the second one has room next to the first one, its load there, and the end of it.
	compareFit: (first: string, second: string) => request<CompareFit>('/api/compare?' + query({ first, second })),
	startCompare: (first: string, second: string) => post<{ ok: boolean }>('/api/compare', { first, second }),
	// unloaded: the model that left the memory, or nothing.
	endCompare: () => request<{ ok: boolean; unloaded: string }>('/api/compare', { method: 'DELETE' }),
	// Speech to text on this computer: the speech model loads, a recording (WAV, 16000 Hz) becomes words, and the models come and go.
	prepareVoice: (model: string) => post<{ ok: boolean }>('/api/voice/prepare', { model }),
	transcribe: (model: string, language: string, sound: Blob, signal?: AbortSignal) =>
		request<{ text: string; language: string }>('/api/voice/transcribe?' + query({ model, language }), { method: 'POST', body: sound, headers: { 'Content-Type': 'audio/wav' }, signal }),
	changeVoiceModel: (action: 'download' | 'cancel' | 'remove', model: string) => post<VoiceState>(`/api/voice/models/${action}`, { model }),
	// The file that lets a model hear. It downloads into the folder of the model.
	addPart: (model: string) => post<DownloadsState>('/api/downloads/part', { model }),
	// Asks Hugging Face, in the background, for the parts and the recommended values that the models of the library miss. With a
	// model: forgets what is known about it and searches again.
	findParts: (model?: string) => post<{ searching: number }>('/api/library/parts', model ? { model } : {}),
	// Changes the expert cache of a model that runs with a fixed size, before its next token and without loading it again.
	resizeExpertCache: (model: string, cacheMib: number) => post<ModelProfileState>('/api/model-cache', { model, cache_mib: cacheMib }),
	getModelTemplate: (model: string) => request<ModelTemplate>('/api/model-template?' + query({ model })),
	// check asks GitHub for the engines there. The answer is kept, so without check the last list comes back.
	getEngines: (check = false) => request<EnginesState>(check ? '/api/engines?check=1' : '/api/engines'),
	downloadEngine: (id: string) => post<{ installed: EnginesState['installed'] }>('/api/engines/download', { id }),
	// "auto" runs the newest installed engine that fits the computer. The model server restarts, and goes back to a working engine on failure.
	applyEngine: (id: string) => post<{ active: string; choice: EnginesState['choice'] }>('/api/engines/apply', { id }),

	// What the computer has, and the read speed of the model drive, measured for two seconds past the file cache.
	getMachine: () => request<Hardware>('/api/hardware'),
	measureDrive: () => post<Hardware>('/api/hardware/measure'),
	// Asks GitHub whether a newer Spark Edge is out. Nothing about the user is sent.
	checkUpdates: () => post<UpdateStatus>('/api/updates/check'),
	getAbout: () => request<AboutInfo>('/api/about'),

	// Settings export goes to the Downloads folder: the manager writes it, so keys never pass through the window.
	exportSettings: (includeSecrets: boolean) => post<{ path: string; name: string; folder: string }>('/api/settings/export', { include_secrets: includeSecrets }),
	// Without a path the manager opens the file dialog of Windows. The answer lists what would change.
	importSettings: (path?: string) => post<SettingsPreview | { cancelled: true }>('/api/settings/import', path ? { path } : {}),
	applySettingsImport: (token: string) => post<Omit<SettingsPreview, 'token' | 'name' | 'created'>>('/api/settings/import/apply', { token }),
	resetSettings: () => post<{ ok: boolean; restart: boolean }>('/api/settings/reset', { confirm: 'reset' }),
	deleteAllConversations: () => post<{ ok: boolean }>('/api/conversations/delete-all', { confirm: 'delete-all' }),
	// A copy of the conversations of the old UI, in its export format, before they move (wave UI-9). part numbers the files of a large one.
	backupLegacyConversations: (items: unknown[], part: number) =>
		post<{ path: string; folder: string; name: string; conversations: number; bytes: number }>('/api/legacy-ui/backup?' + query({ part }), items),

	// Downloads from Hugging Face.
	getDownloads: () => request<DownloadsState>('/api/downloads'),
	addDownload: (url: string, extraUrls: string[] = []) => post<DownloadsState>('/api/downloads', { url, extra_urls: extraUrls }),
	pauseDownload: (id: string) => post<DownloadsState>('/api/downloads/pause', { id }),
	resumeDownload: (id: string) => post<DownloadsState>('/api/downloads/resume', { id }),
	removeDownload: (id: string) => post<DownloadsState>('/api/downloads/remove', { id }),
	searchModels: (q: string) => request<{ models: SearchModel[] }>('/api/downloads/search?' + query({ q })),
	getCatalog: (repo: string) => request<Catalog>('/api/downloads/catalog?' + query({ repo })),
	getDownloadSettings: () => request<DownloadSettings>('/api/downloads/settings'),
	setDownloadSettings: (patch: Partial<Pick<DownloadSettings, 'verify' | 'huggingface' | 'directory'>>) => post<DownloadSettings>('/api/downloads/settings', patch),
	connectAccount: (token: string) => post<DownloadSettings>('/api/downloads/account', { token }),
	disconnectAccount: () => remove<DownloadSettings>('/api/downloads/account'),

	// Folders that are scanned for models, and drive usage.
	getModelFolders: () => request<{ folders: ModelFolder[] }>('/api/model-folders'),
	// listed: the folder was scanned already, by itself or inside another folder of the list.
	addModelFolder: (path: string) => post<{ ok: boolean; path: string; models: number; listed: boolean }>('/api/model-folders', { path }),
	removeModelFolder: (path: string) => remove<{ ok: boolean }>('/api/model-folders?' + query({ path })),
	getStorage: () => request<StorageUsage>('/api/storage'),
	getConfig: () => request<RouterConfig>('/api/config'),
	// Model server settings take effect when the model server restarts; status.pending says one is waiting.
	setConfig: (patch: Partial<RouterConfig>, revision: number) => post<{ ok: boolean; status: ManagerStatus }>('/api/config', { ...patch, revision }),
	clearPromptCache: () => post<{ used_mib: number; entries: number }>('/api/prompt-disk-cache/clear'),

	// Conversations, kept by the manager so every window sees the same ones. A save needs the revision it read.
	listConversations: (search = '', trash = false, signal?: AbortSignal) => request<ConversationList>('/api/conversations' + (search || trash ? '?' + query({ ...(search ? { q: search } : {}), ...(trash ? { trash: 1 } : {}) }) : ''), { signal }),
	getConversation: (id: string) => request<Conversation>('/api/conversations/' + encodeURIComponent(id)),
	createConversation: (conversation: Partial<Conversation>) => post<Conversation>('/api/conversations', conversation),
	saveConversation: (id: string, conversation: Omit<Conversation, 'revision'>, revision: number) =>
		request<Conversation>('/api/conversations/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ ...conversation, revision }) }),
	updateConversation: (id: string, changes: Partial<Pick<Conversation, 'name' | 'pinned' | 'project'>>, revision: number) =>
		request<ConversationSummary>('/api/conversations/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ ...changes, revision }) }),
	// To the recycle bin. permanent deletes one that is already there.
	deleteConversation: (id: string, permanent = false) => remove<{ ok: boolean }>('/api/conversations/' + encodeURIComponent(id) + (permanent ? '?permanent=1' : '')),
	restoreConversation: (id: string) => post<ConversationSummary>('/api/conversations/' + encodeURIComponent(id) + '/restore'),
	// Deletes everything in the recycle bin for good.
	emptyTrash: () => post<{ deleted: number }>('/api/conversations/empty-trash'),

	// The prompt library. A deleted prompt comes back when it is created again with its id.
	getPrompts: () => request<PromptList>('/api/prompts'),
	addExamplePrompts: (prompts: PromptInput[]) => post<PromptList>('/api/prompts/examples', prompts),
	createPrompt: (prompt: PromptInput & Partial<Prompt>) => post<Prompt>('/api/prompts', prompt),
	savePrompt: (id: string, prompt: PromptInput, revision: number) => request<Prompt>('/api/prompts/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ ...prompt, revision }) }),
	deletePrompt: (id: string) => remove<{ ok: boolean }>('/api/prompts/' + encodeURIComponent(id)),

	// The sampling profiles of the user, and what the user saved for each model. Null gives a model the values of its maker back.
	getSampling: () => request<SamplingState>('/api/sampling-profiles'),
	createSampling: (profile: Pick<SamplingProfile, 'name' | 'values'> & Partial<SamplingProfile>) => post<SamplingProfile>('/api/sampling-profiles', profile),
	saveSampling: (id: string, profile: Pick<SamplingProfile, 'name' | 'values'>, revision: number) => request<SamplingProfile>('/api/sampling-profiles/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify({ ...profile, revision }) }),
	deleteSampling: (id: string) => remove<{ ok: boolean }>('/api/sampling-profiles/' + encodeURIComponent(id)),
	saveModelSampling: (model: string, profile: Pick<ModelSampling, 'own' | 'name' | 'values'> | null, revision: number) => saveSamplingOf({ model, profile, revision }),
	// From a backup: the model is named by its file, as it can have another id here.
	restoreModelSampling: (key: string, profile: Pick<ModelSampling, 'own' | 'name' | 'values'>) => saveSamplingOf({ key, profile, revision: 0 }),

	// Projects. The list has the files without their text; one project comes with it.
	getProjects: () => request<ProjectList>('/api/projects'),
	getProject: (id: string) => request<ProjectContent>(project(id)),
	createProject: (value: Partial<ProjectFields & Omit<ProjectContent, 'files'>> & { files?: ProjectFileInput[] }) => post<Project>('/api/projects', value),
	updateProject: (id: string, changes: Partial<ProjectFields>, revision: number) => request<Project>(project(id), { method: 'PATCH', body: JSON.stringify({ ...changes, revision }) }),
	// Its conversations stay, outside of any project.
	deleteProject: (id: string) => remove<{ ok: boolean; conversations: number }>(project(id)),
	addProjectFile: (id: string, file: ProjectFileInput) => post<Project>(project(id) + '/files', file),
	removeProjectFile: (id: string, file: string) => remove<Project>(project(id) + '/files/' + encodeURIComponent(file)),

	// A file attached to a message: sent as it is, with its name in a header.
	async uploadAttachment(file: Blob, name: string): Promise<StoredAttachment> {
		const response = await fetch('/api/attachments', { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) } });
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok) throw errorFromBody(response.status, body, response.statusText);
		return body as StoredAttachment;
	},

	// MCP servers. The first call connects the servers that are on. Values of headers and variables are sent and never returned.
	getMcp: () => request<McpState>('/api/mcp'),
	addMcpServer: (server: McpServerInput) => post<McpServer>('/api/mcp/servers', server),
	updateMcpServer: (id: string, patch: McpServerInput) => request<McpServer>(mcp(id), { method: 'PATCH', body: JSON.stringify(patch) }),
	removeMcpServer: (id: string) => remove<{ ok: boolean }>(mcp(id)),
	restoreMcpServer: (id: string) => post<McpServer>(mcp(id) + '/restore'),
	refreshMcpServer: (id: string) => post<McpServer>(mcp(id) + '/refresh'),
	getMcpLog: (id: string) => request<{ lines: McpLogLine[] }>(mcp(id) + '/log'),
	importMcpServers: (file: unknown) => post<McpImportResult>('/api/mcp/import', file),
	testMcpServer: (server: McpServerInput, signal?: AbortSignal) => request<McpTestResult>('/api/mcp/test', { method: 'POST', body: JSON.stringify(server), signal }),
	readMcpResource: (id: string, uri: string) => post<{ contents: McpContent[] }>(mcp(id) + '/resource', { uri }),
	getMcpPrompt: (id: string, name: string, values: Record<string, string>) => post<{ description?: string; messages: McpPromptMessage[] }>(mcp(id) + '/prompt', { name, arguments: values }),
	// Suggestions for a value of a prompt or of a resource template.
	completeMcp: (id: string, ref: { type: 'ref/prompt'; name: string } | { type: 'ref/resource'; uri: string }, argument: { name: string; value: string }) =>
		post<{ completion?: { values?: string[] } }>(mcp(id) + '/complete', { ref, argument }),

	// The tools the manager runs for a model. approved says that the user allowed this call.
	getTools: () => request<ToolList>('/api/tools'),
	callTool: (call: { name: string; source?: string; server?: string; tool?: string; arguments: Record<string, unknown>; conversation: string; approved: boolean }, signal?: AbortSignal) =>
		request<ToolResult>('/api/tools/call', { method: 'POST', body: JSON.stringify(call), signal }),

	// The working folder, for "@" in the message box.
	findWorkspaceFiles: (q: string, signal?: AbortSignal) => request<WorkspaceFiles>('/api/workspace/files?' + query({ q }), { signal }),
	async readWorkspaceFile(path: string): Promise<Blob> {
		const response = await fetch('/api/workspace/file?' + query({ path }));
		if (!response.ok) throw errorFromBody(response.status, await response.json().catch(() => null), response.statusText);
		return response.blob();
	}
};

export const attachmentUrl = (id: string) => '/api/attachments/' + encodeURIComponent(id);

// The diagnostics bundle downloads as a file, so it is a link and not a fetch.
export const diagnosticsUrl = '/api/diagnostics/bundle';

export const logUrl = (session: string) => '/api/logs/download?' + query({ session });
