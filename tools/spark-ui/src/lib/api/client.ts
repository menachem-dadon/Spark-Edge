// Typed client for the Spark Edge manager API. The UI is served by the manager, so every path is same-origin.

export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'ApiError';
	}
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		headers: { 'Content-Type': 'application/json', ...init?.headers }
	});
	const body: unknown = await response.json().catch(() => null);
	if (!response.ok) {
		const message = body && typeof body === 'object' && 'error' in body ? String(body.error) : response.statusText;
		throw new ApiError(response.status, message);
	}
	if (!body || typeof body !== 'object') throw new ApiError(response.status, 'The manager sent a response that is not JSON.');
	return body as T;
}

export interface ApplicationSettings {
	revision: number;
	locale?: 'he' | 'en';
	background_mode?: boolean;
	launch_at_login?: boolean;
	power_saving_on_battery?: boolean;
	default_model?: string;
	keepalive_seconds?: number;
}

export type ApplicationPatch = Partial<Omit<ApplicationSettings, 'revision'>> & { revision: number };

export const api = {
	getApplication: () => request<ApplicationSettings>('/api/application'),
	setApplication: (patch: ApplicationPatch) => request<ApplicationSettings>('/api/application', { method: 'POST', body: JSON.stringify(patch) })
};
