// The question before the user stops the answers of others: to load a model in the only free slot, or to unload a model.
import { getContext, setContext } from 'svelte';
import { ApiError } from '$lib/api/client';

export interface SwapQuestion {
	// The model that the user chose, and the one that answers now. No chosen model: the question is about unloading.
	model?: string;
	busyModel: string;
	// What keeps it: chat (an answer in a window), helper (a title or a summary), agent, api.
	kind: string;
	// The agent or the program, when it is known.
	name: string;
}

// The question that a refused load, or without a chosen model a refused unload, asks, or undefined when the refusal is about something else.
export function swapQuestion(reason: unknown, model?: string): SwapQuestion | undefined {
	if (!(reason instanceof ApiError) || reason.code !== (model ? 'SE-BUSY-SWAP' : 'SE-BUSY-UNLOAD')) return undefined;
	const text = (key: string) => (typeof reason.details[key] === 'string' ? (reason.details[key] as string) : '');
	return { ...(model ? { model } : {}), busyModel: text('busy_model'), kind: text('kind') || 'chat', name: text('name') };
}

export class SwapAsk {
	question = $state<SwapQuestion | null>(null);
	#resolve: ((yes: boolean) => void) | undefined;

	ask(question: SwapQuestion): Promise<boolean> {
		// a new question answers the one before it with "no"
		this.#resolve?.(false);
		this.question = question;
		return new Promise((resolve) => (this.#resolve = resolve));
	}

	answer(yes: boolean): void {
		const resolve = this.#resolve;
		this.#resolve = undefined;
		this.question = null;
		resolve?.(yes);
	}
}

const KEY = Symbol('swap-ask');

export function provideSwapAsk(ask = new SwapAsk()): SwapAsk {
	setContext(KEY, ask);
	return ask;
}

export function useSwapAsk(): SwapAsk | undefined {
	return getContext<SwapAsk | undefined>(KEY);
}
