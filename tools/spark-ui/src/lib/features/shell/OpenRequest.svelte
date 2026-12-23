<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api/client';
	import type { OpenedRequest } from '$lib/api/types';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { problemKey } from '$lib/features/models/opened-file';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useShell } from './shell.svelte';

	// What Windows asked for (wave UI-10): a model of the taskbar menu, a model file, or a file that the Explorer menu added.
	// The address holds only a token, and the request behind it opens once.
	interface Props {
		token: string;
	}

	let { token }: Props = $props();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const shell = useShell();
	const actions = useModelActions();
	let asked = $state.raw<OpenedRequest | null>(null);

	// This screen is only a way in, so the back button skips it.
	const leave = (href: string) => goto(href, { replaceState: true });

	// A token answers once, so the page asks again only when the token itself is another one.
	const asking = $derived(token);
	$effect(() => {
		const wanted = asking;
		let current = true;
		api.takeOpened(wanted).then(
			(value) => current && (asked = value),
			(reason: unknown) => {
				if (!current) return;
				// Opened already: a reload, or the back button.
				if (!(reason instanceof ApiError && reason.status === 404)) untrack(() => actions.error(reason));
				void leave('#/chat');
			}
		);
		return () => {
			current = false;
			asked = null;
		};
	});

	$effect(() => {
		const request = asked;
		// A window that just started waits for the library.
		if (!request || !live.library) return;
		untrack(() => {
			asked = null;
			void open(request);
		});
	});

	async function open(request: OpenedRequest) {
		if (request.kind === 'file') {
			shell.openedFile = request;
			await leave('#/models');
		} else if (request.kind === 'model') {
			const model = live.library?.models.find((item) => item.id === request.id);
			if (!model || !model.available) {
				toast.show(i18n.t('open.modelGone'), { tone: 'error' });
				await leave('#/models');
				return;
			}
			actions.chat(model, true);
		} else if (request.problem || !request.id) {
			toast.show(i18n.t('open.notAdded', { file: request.filename, reason: i18n.t(problemKey(request.problem)) }), { tone: 'error' });
			await leave('#/models');
		} else {
			const library = await api.getLibrary().catch(() => null);
			if (library) live.apply('library', library);
			const model = live.library?.models.find((item) => item.id === request.id);
			toast.show(i18n.t('open.added', { model: model?.display_name ?? request.filename }));
			await leave(`#/models/${encodeURIComponent(request.id)}`);
		}
	}
</script>
