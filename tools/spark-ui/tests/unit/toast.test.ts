import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster, TOAST_MS } from '$lib/design-system/toast.svelte';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('toast', () => {
	it('goes away by itself after the set time', () => {
		const toaster = new Toaster();
		toaster.show('Copied');
		vi.advanceTimersByTime(TOAST_MS - 1);
		expect(toaster.current?.text).toBe('Copied');
		vi.advanceTimersByTime(1);
		expect(toaster.current).toBeNull();
	});

	it('replaces the toast on screen with a new one', () => {
		const toaster = new Toaster();
		toaster.show('First');
		vi.advanceTimersByTime(TOAST_MS - 100);
		toaster.show('Second');
		vi.advanceTimersByTime(200);
		expect(toaster.current?.text).toBe('Second');
	});

	it('stops the time while the pointer or focus is on it', () => {
		const toaster = new Toaster();
		toaster.show('Stay');
		vi.advanceTimersByTime(1000);
		toaster.pause();
		vi.advanceTimersByTime(TOAST_MS * 3);
		expect(toaster.current?.text).toBe('Stay');
		toaster.resume();
		vi.advanceTimersByTime(TOAST_MS - 1000);
		expect(toaster.current).toBeNull();
	});

	it('runs the undo action once and closes', () => {
		const toaster = new Toaster();
		const undo = vi.fn();
		toaster.show('Deleted', { undo });
		toaster.undo();
		toaster.undo();
		expect(undo).toHaveBeenCalledTimes(1);
		expect(toaster.current).toBeNull();
	});
});
