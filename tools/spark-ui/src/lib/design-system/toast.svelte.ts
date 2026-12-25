import { getContext, setContext } from 'svelte';

export type ToastTone = 'success' | 'error';

export interface ToastItem {
	id: number;
	text: string;
	// "error" draws the alert icon in the danger color.
	tone: ToastTone;
	undo?: () => void;
	// Another action, with its own text.
	action?: { label: string; run: () => void };
}

// How long a toast stays, as in the approved design. The time stops while the pointer or focus is on it.
export const TOAST_MS = 4200;

// One toast at a time: a new toast replaces the one on screen.
export class Toaster {
	current = $state<ToastItem | null>(null);
	// What only a screen reader hears.
	said = $state({ id: 0, text: '' });
	#next = 1;
	#saidTimer: ReturnType<typeof setTimeout> | undefined;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#left = TOAST_MS;
	#since = 0;

	show(text: string, options: { undo?: () => void; tone?: ToastTone; action?: { label: string; run: () => void } } = {}): void {
		this.#clear();
		this.current = { id: this.#next++, text, tone: options.tone ?? 'success', undo: options.undo, action: options.action };
		this.#left = TOAST_MS;
		this.#start();
	}

	// For a result that the screen shows by itself: no notice over it, only words for a screen reader.
	say(text: string): void {
		clearTimeout(this.#saidTimer);
		this.said = { id: this.said.id + 1, text };
		this.#saidTimer = setTimeout(() => (this.said = { id: this.said.id + 1, text: '' }), TOAST_MS);
	}

	dismiss(): void {
		this.#clear();
		this.current = null;
	}

	undo(): void {
		const action = this.current?.undo;
		this.dismiss();
		action?.();
	}

	act(): void {
		const action = this.current?.action;
		this.dismiss();
		action?.run();
	}

	pause(): void {
		if (this.#timer === undefined) return;
		this.#clear();
		this.#left = Math.max(0, this.#left - (Date.now() - this.#since));
	}

	resume(): void {
		if (this.current && this.#timer === undefined) this.#start();
	}

	#start(): void {
		this.#since = Date.now();
		this.#timer = setTimeout(() => {
			this.#timer = undefined;
			this.current = null;
		}, this.#left);
	}

	#clear(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
	}
}

const KEY = Symbol('toaster');

export function provideToaster(toaster = new Toaster()): Toaster {
	setContext(KEY, toaster);
	return toaster;
}

export function useToast(): Toaster {
	const toaster = getContext<Toaster | undefined>(KEY);
	if (!toaster) throw new Error('useToast needs a ToastHost above it.');
	return toaster;
}
