<script lang="ts">
	import { page } from '$app/state';
	import type { DownloadJob } from '$lib/api/types';
	import { layerOpen } from '$lib/design-system/frame';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { working } from './downloads';
	import { holdsFile, showInLibrary } from './kinds';
	import { fileNameOf } from './model-names';

	// Follows the downloads of this window. When one ends, a user who watches the downloads goes to the new model in the library, and
	// everyone else gets a notice with a way there.
	const live = useLive();
	const shell = useShell();
	const toast = useToast();
	const i18n = useI18n();

	// How long the library gets to find a file that came.
	const PATIENCE = 20_000;

	const running = new Set<string>();
	let came = $state.raw<readonly DownloadJob[]>([]);

	$effect(() => {
		const ended: DownloadJob[] = [];
		for (const job of live.downloads?.jobs ?? []) {
			if (working(job)) running.add(job.id);
			else if (job.status === 'completed' && running.delete(job.id) && !job.part_of) ended.push(job);
		}
		if (!ended.length) return;
		came = [...came, ...ended];
		setTimeout(() => drop(ended), PATIENCE);
	});

	const drop = (jobs: readonly DownloadJob[]) => (came = came.filter((job) => !jobs.includes(job)));

	$effect(() => {
		for (const job of came) {
			const model = live.library?.models.find((item) => holdsFile(item, job.path));
			if (!model) continue;
			drop([job]);
			// The wizard says by itself that its model is here.
			if (shell.onboardingOpen) continue;
			if (model.draft_only) {
				toast.show(i18n.t('downloads.arrivedFile', { file: fileNameOf(job.path) }));
				continue;
			}
			const more = (live.downloads?.jobs ?? []).some(working);
			const watching = page.route.id === '/discover/[[tab]]' && page.params.tab === 'downloads' && !layerOpen('.menu, .dialog, .window, .palette');
			if (watching && !more) {
				toast.say(i18n.t('downloads.arrived', { model: model.display_name }));
				showInLibrary(shell, model);
			} else toast.show(i18n.t('downloads.arrived', { model: model.display_name }), { action: { label: i18n.t('downloads.show'), run: () => showInLibrary(shell, model) } });
		}
	});
</script>
