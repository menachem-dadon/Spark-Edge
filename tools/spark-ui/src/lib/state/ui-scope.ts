import { getContext, setContext } from 'svelte';
import { hasText, localeInfo, translate, type Direction, type Locale, type MessageKey, type Params } from '$lib/i18n';
import type { Theme } from '$lib/design-system/tokens';
import { levelAtLeast, type Level } from './preferences.svelte';

// What a part of the page renders with. The app sets one scope; the gallery frames set their own theme and language.
export interface UiScope {
	readonly locale: Locale;
	readonly dir: Direction;
	readonly theme: Theme;
	readonly level: Level;
	// Where menus and dialogs attach. Unset means document.body.
	readonly portal: HTMLElement | undefined;
	// Another screen covers this part (Keep.svelte): its menus close, and its timers and the keys it takes from the window stop.
	readonly away?: boolean;
	// Nothing in it runs. It stays true until the part is awake again, for a motion that would play then.
	readonly asleep?: boolean;
}

const KEY = Symbol('ui-scope');

const fallback: UiScope = { locale: 'he', dir: 'rtl', theme: 'light', level: 'basic', portal: undefined };

export function setUiScope(scope: UiScope): void {
	setContext(KEY, scope);
}

export function useUiScope(): UiScope {
	return getContext<UiScope | undefined>(KEY) ?? fallback;
}

export interface I18n {
	readonly locale: Locale;
	readonly dir: Direction;
	t(key: MessageKey, params?: Params): string;
}

export function useI18n(): I18n {
	const scope = useUiScope();
	return {
		get locale() {
			return scope.locale;
		},
		get dir() {
			return scope.dir;
		},
		t: (key, params) => translate(scope.locale, key, params)
	};
}

export function useLevel(): { readonly current: Level; atLeast(min: Level): boolean } {
	const scope = useUiScope();
	return {
		get current() {
			return scope.level;
		},
		atLeast: (min) => levelAtLeast(scope.level, min)
	};
}

// What a setting says about itself: one short line on the screen, and the whole explanation in the "?" beside its name. A key with
// ".always" shows its line at every level, and one with ".short" only at the basic level. Without them there is only the "?".
export function useExplain(): (key: MessageKey, params?: Params) => { short: string | undefined; help: string | undefined } {
	const i18n = useI18n();
	const level = useLevel();
	return (key, params) => {
		const line = [`${key}.always`, level.current === 'basic' ? `${key}.short` : ''].find(hasText);
		const short = line && i18n.t(line, params);
		const help = i18n.t(key, params);
		return { short, help: help === short ? undefined : help };
	};
}

export function scopeFor(locale: Locale): Pick<UiScope, 'locale' | 'dir'> {
	return { locale, dir: localeInfo[locale].dir };
}
