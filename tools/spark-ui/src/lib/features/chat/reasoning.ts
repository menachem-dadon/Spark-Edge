import type { MessageKey, Params } from '$lib/i18n';
import type { ChatSettings } from './settings';
import type { ChatMessage } from './types';

export interface ReasoningCapabilities {
	supported: boolean;
	toggle: boolean;
	prefix: boolean;
	levels: string[];
	rejected: string[];
	// The level that the template of the model takes when the request names none.
	standard?: string;
}

export interface ReasoningProfile {
	levels?: string[];
	off?: string;
	message?: string;
	tokens?: Partial<Record<BudgetLevel, number>>;
	seconds?: Partial<Record<BudgetLevel, number>>;
}

export const budgetLevels = ['low', 'medium', 'high', 'max'] as const;
export type BudgetLevel = (typeof budgetLevels)[number];
export type TemplateReasoning = NonNullable<ChatMessage['spark_reasoning']>;
export const tokenKeys = { low: 'reasoningLow', medium: 'reasoningMedium', high: 'reasoningHigh', max: 'reasoningMax' } as const;
export const timeKeys = { low: 'reasoningLowSeconds', medium: 'reasoningMediumSeconds', high: 'reasoningHighSeconds', max: 'reasoningMaxSeconds' } as const;

export function readReasoningCapabilities(raw: unknown): ReasoningCapabilities {
	const caps = (raw ?? {}) as Record<string, unknown>;
	const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
	const levels = strings(caps.reasoning_effort_levels);
	return {
		supported: caps.supports_thinking === true || caps.supports_thinking_toggle === true || levels.length > 0,
		toggle: caps.supports_thinking_toggle === true,
		prefix: caps.reasoning_effort_changes_prefix === true,
		levels,
		rejected: strings(caps.reasoning_effort_rejected),
		...(typeof caps.reasoning_effort_default === 'string' && caps.reasoning_effort_default ? { standard: caps.reasoning_effort_default } : {})
	};
}

// The upstream menu and request choose native effort or the token budget independently of model name.
export function reasoningMenu(caps: ReasoningCapabilities | undefined, profile: ReasoningProfile = {}) {
	const levels = (profile.levels ?? caps?.levels ?? []).filter((level) => !['model', 'off', 'none', 'no_think', profile.off].includes(level) && !caps?.rejected.includes(level));
	const native = [...new Set(levels)];
	return {
		native,
		choices: caps?.supported || native.length > 0 ? ['model', 'off', ...(native.length ? native : budgetLevels)] : [],
		forcedOff: !caps?.toggle && !profile.off
	};
}

export function budgetFor(settings: ChatSettings, profile: ReasoningProfile, level: BudgetLevel): number {
	return settings.reasoningUnit === 'time'
		? profile.seconds?.[level] ?? settings[timeKeys[level]]
		: profile.tokens?.[level] ?? settings[tokenKeys[level]];
}

type Translate = (key: MessageKey, params?: Params) => string;
type Menu = ReturnType<typeof reasoningMenu>;

const names: Record<string, MessageKey> = { model: 'chat.reasonModel', off: 'chat.reasonOff', minimal: 'chat.reasonMinimal', low: 'chat.reasonLow', medium: 'chat.reasonMedium', high: 'chat.reasonHigh', xhigh: 'chat.reasonXhigh', max: 'chat.reasonMax' };

// A level that only one model knows keeps its own name.
export function reasoningName(level: string, t: Translate): string {
	const key = Object.hasOwn(names, level) ? names[level] : undefined;
	return key ? t(key) : level;
}

export function budgetText(limit: number, unit: ChatSettings['reasoningUnit'], t: Translate): string {
	if (limit < 0) return t('chat.reasonUnlimited');
	if (unit === 'tokens') return t('chat.reasonTokens', { count: limit });
	return limit >= 60 && limit % 60 === 0 ? t('chat.reasonMinutes', { count: limit / 60 }) : t('chat.reasonSeconds', { count: limit });
}

// The points of the slider. "Model" is not one of them: it says that nobody chose, and then levelOf gives the point.
export function reasoningStops(menu: Menu, settings: ChatSettings, profile: ReasoningProfile, t: Translate) {
	return menu.choices
		.filter((level) => level !== 'model')
		.map((level) => ({
			value: level,
			label: reasoningName(level, t),
			hint: level === 'off' ? t('chat.reasonOffHint') : menu.native.length ? t('chat.reasonNativeHint') : budgetText(budgetFor(settings, profile, level as BudgetLevel), settings.reasoningUnit, t)
		}));
}

// Our own default, for a model whose file names none.
const OUR_LEVEL = 'high';
const order = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// A level that this model does not have gives the closest one that it has, and the lower one of two that are as close.
function closest(menu: Menu, level: string): string {
	if (['off', 'none', 'no_think'].includes(level)) return 'off';
	const levels = menu.choices.filter((item) => item !== 'model' && item !== 'off');
	if (levels.includes(level)) return level;
	const far = (item: string) => Math.abs(order.indexOf(item) - order.indexOf(level));
	const known = order.includes(level) ? order.filter((item) => levels.includes(item)).sort((a, b) => far(a) - far(b)) : [];
	return known[0] ?? levels.at(-1) ?? 'off';
}

// The one place that says how deep a model thinks, for the message box, the page of the model and every request: what the
// conversation chose, then the depth on the page of the model ("saved"), then what the maker set in the file, then ours.
// Nothing for a model that does not think.
export function levelOf(menu: Menu, caps: ReasoningCapabilities | undefined, saved: string | undefined, chosen = 'model'): string | undefined {
	if (!menu.choices.length) return undefined;
	return closest(menu, [chosen, saved].find((level) => level && level !== 'model' && level !== 'default') ?? caps?.standard ?? OUR_LEVEL);
}

export function reasoningRequest(settings: ChatSettings, caps: ReasoningCapabilities | undefined, profile: ReasoningProfile = {}, previous: TemplateReasoning = {}, saved?: string) {
	const menu = reasoningMenu(caps, profile);
	const { choices, native, forcedOff } = menu;
	const choice = levelOf(menu, caps, saved, settings.reasoning);
	let template: TemplateReasoning = {};
	let budget: number | undefined;
	let seconds: number | undefined;
	if (choice) {
		if (choice === 'off') {
			if (forcedOff) {
				template = previous;
				budget = 0;
			} else if (caps?.toggle) {
				template.enable_thinking = false;
			} else {
				template.reasoning_effort = profile.off;
			}
		} else if (native.includes(choice)) {
			template.reasoning_effort = choice;
		} else {
			template.enable_thinking = true;
			const limit = budgetFor(settings, profile, choice as BudgetLevel);
			budget = settings.reasoningUnit === 'time' ? -1 : limit;
			if (settings.reasoningUnit === 'time' && limit >= 0) seconds = limit;
		}
	}
	return { template, budget, seconds, message: choices.length ? profile.message ?? '' : undefined };
}

export interface ReasoningClock {
	block: number;
	started: number;
	sent: boolean;
}

// Timer starts on a reasoning delta and shares its one control call with the button.
// The last block's deadline and dispatch state survive replay of the SSE stream.
export class ReasoningTimer {
	#active = false;
	#clock: ReasoningClock = { block: 0, started: 0, sent: false };
	#timeout: ReturnType<typeof setTimeout> | undefined;

	constructor(
		private readonly seconds: number | undefined,
		private readonly end: () => Promise<boolean>,
		private readonly restored?: ReasoningClock,
		private readonly save?: (clock: ReasoningClock) => void
	) {}

	start(): void {
		if (this.#active) return;
		this.#active = true;
		const block = this.#clock.block + 1;
		const earlier = this.restored && block < this.restored.block;
		this.#clock = this.restored?.block === block ? { ...this.restored } : { block, started: Date.now(), sent: Boolean(earlier) };
		if (!earlier) this.save?.(this.#clock);
		if (this.seconds !== undefined && !this.#clock.sent) {
			const remaining = this.seconds * 1000 - (Date.now() - this.#clock.started);
			this.#timeout = setTimeout(() => void this.stop(), Math.max(0, remaining));
		}
	}

	stop(): Promise<boolean> {
		if (!this.#active || this.#clock.sent) return Promise.resolve(false);
		this.#clock.sent = true;
		this.save?.(this.#clock);
		clearTimeout(this.#timeout);
		return this.end();
	}

	finish(): void {
		clearTimeout(this.#timeout);
		this.#active = false;
	}
}
