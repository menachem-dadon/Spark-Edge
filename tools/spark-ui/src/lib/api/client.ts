// Typed client for the Spark Edge manager API. The UI is served by the manager, so every path is same-origin.
import type { ApplicationPatch, ApplicationSettings, ManagerStatus, UiPreferences } from './types';

export type { ApplicationPatch, ApplicationSettings } from './types';

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
		// The Spark Edge error code from errors.json, such as SE-BUSY-EVENTS, when the manager sent one.
		readonly code?: string
	) {
		super(message);
		this.name = 'ApiError';
	}
}

// The manager sends {"error": "text"} for its own routes and {"error": {"message", "spark_edge_code"}} for API errors.
export function errorFromBody(status: number, body: unknown, fallback: string): ApiError {
	if (body && typeof body === 'object' && 'error' in body) {
		const error = (body as { error: unknown }).error;
		if (typeof error === 'string') return new ApiError(status, error);
		if (error && typeof error === 'object') {
			const detail = error as { message?: unknown; spark_edge_code?: unknown };
			return new ApiError(status, typeof detail.message === 'string' ? detail.message : fallback, typeof detail.spark_edge_code === 'string' ? detail.spark_edge_code : undefined);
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

export const api = {
	getApplication: () => request<ApplicationSettings>('/api/application'),
	setApplication: (patch: ApplicationPatch) => post<ApplicationSettings>('/api/application', patch),
	getUiPreferences: () => request<UiPreferences>('/api/ui-preferences'),
	// Merges the values into the stored ones. null removes a value. Without a revision, the last writer wins per value.
	setUiPreferences: (values: Record<string, unknown>, revision?: number) => post<UiPreferences>('/api/ui-preferences', revision === undefined ? { values } : { values, revision }),
	getStatus: () => request<ManagerStatus>('/api/status'),
	startServer: () => post<{ ok: boolean }>('/api/start'),
	restartServer: () => post<{ ok: boolean }>('/api/restart')
};

// The diagnostics bundle downloads as a file, so it is a link and not a fetch.
export const diagnosticsUrl = '/api/diagnostics';
