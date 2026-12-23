import type { FileProblem } from '$lib/api/types';
import type { MessageKey } from '$lib/i18n';

// Why a file that Windows opened is not a model that Spark Edge can use.
export function problemKey(problem: FileProblem | null | undefined): MessageKey {
	if (problem === 'missing') return 'open.missing';
	if (problem === 'projector') return 'open.projector';
	return 'open.unreadable';
}
