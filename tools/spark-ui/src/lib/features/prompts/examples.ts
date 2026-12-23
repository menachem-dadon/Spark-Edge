// The prompts that a new library starts with. Their texts are translations, so a Hebrew window gets Hebrew prompts.
import type { MessageKey } from '$lib/i18n';
import type { PromptInput, PromptKind } from './types';

const list = [
	['summary', 'writing'],
	['simple', 'writing'],
	['translate', 'translate'],
	['review', 'code'],
	['mail', 'writing'],
	['commit', 'code']
] as const satisfies readonly (readonly [string, PromptKind])[];

export function examplePrompts(t: (key: MessageKey) => string): PromptInput[] {
	return list.map(([id, kind]) => ({ name: t(`prompts.${id}.name`), shortcut: t(`prompts.${id}.key`), kind, text: t(`prompts.${id}.text`) }));
}
