// Which model answers in this window. The picker shows it and a message goes to it, so it is always a model that is loaded or
// loads now, and never a name that an old conversation, a setting or the order of the library suggests.
import type { RuntimeModel } from '$lib/api/types';
import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';

// unknown: the state of the engine has not arrived yet. none: no model is loaded.
export type ActiveState = 'unknown' | 'none' | 'loading' | 'loaded';

export interface ActiveModel {
	id: string;
	state: ActiveState;
}

export interface ActiveInput {
	// The engine told which models run.
	known: boolean;
	models: readonly RuntimeModel[];
	// A model whose load was asked a moment ago, before the engine reports it.
	asked: string;
	// The last model that the user chose, or wrote to, in this window.
	chosen: string;
	// The model that wrote last in the open conversation.
	conversation: string;
	// The background model, which writes titles. It answers only when the user chose it, or when no other model runs.
	helper: string;
	// A model that loads again after the model server started.
	reloading: string;
}

export function activeModel(input: ActiveInput): ActiveModel {
	if (input.asked) return { id: input.asked, state: 'loading' };
	if (!input.known) return { id: '', state: 'unknown' };
	const running: ActiveModel[] = [];
	for (const model of input.models) {
		const status = runtimeStatus(input.models, model.id);
		if (isLoaded(status)) running.push({ id: model.id, state: 'loaded' });
		else if (status === 'loading' || model.id === input.reloading) running.push({ id: model.id, state: 'loading' });
	}
	const find = (id: string) => (id ? running.find((model) => model.id === id) : undefined);
	const others = running.filter((model) => model.id !== input.helper);
	const last = input.models.find((model) => model.sparkmoe?.last_loaded)?.id;
	return (
		find(input.chosen) ??
		find(input.conversation) ??
		others.find((model) => model.state === 'loaded' && model.id === last) ??
		others.find((model) => model.state === 'loaded') ??
		others[0] ??
		running[0] ?? { id: '', state: 'none' }
	);
}
