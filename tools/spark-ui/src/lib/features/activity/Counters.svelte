<script lang="ts">
	import { api } from '$lib/api/client';
	import CodeBlock from '$lib/design-system/components/CodeBlock.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import LevelBadge from '$lib/design-system/components/LevelBadge.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText } from '$lib/files';
	import { useI18n } from '$lib/state/ui-scope';
	import { counterGroups, counterText, engineCounters, numbersOf, technicalName, type Counters } from './counters';

	// Every counter of a model since it loaded, and the settings it really runs with (developer level).
	interface Props {
		model: string;
		name: string;
	}

	let { model, name }: Props = $props();
	const i18n = useI18n();
	const toast = useToast();

	async function copy(text: string) {
		const done = await copyText(text);
		if (done) toast.say(i18n.t('counters.copied'));
		else toast.show(i18n.t('server.copyFailed'), { tone: 'error' });
		return done;
	}

	let values = $state.raw<Counters | null>(null);
	let failed = $state(false);
	let runtime = $state('');

	$effect(() => {
		const id = model;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		async function read() {
			const [paging, engine] = await Promise.allSettled([api.getPagingCounters(id), api.getEngineMetrics(id)]);
			if (stopped) return;
			failed = paging.status === 'rejected';
			if (paging.status === 'fulfilled') values = numbersOf(paging.value, engine.status === 'fulfilled' ? engineCounters(engine.value) : null);
			timer = setTimeout(() => void read(), 2000);
		}
		void read();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});

	$effect(() => {
		const id = model;
		let stopped = false;
		void Promise.allSettled([api.getRuntimeConfig(id), api.getHardware()]).then(([config, hardware]) => {
			if (!stopped) runtime = JSON.stringify({ runtime: config.status === 'fulfilled' ? config.value : null, hardware: hardware.status === 'fulfilled' ? hardware.value : null }, null, 2);
		});
		return () => (stopped = true);
	});
</script>

<h2 class="section-title">{i18n.t('counters.title')}<LevelBadge level="developer" /><span class="end muted since"><bdi>{name}</bdi>{' · '}{i18n.t('counters.since')}</span></h2>
{#if failed && !values}
	<p class="muted" role="status">{i18n.t('counters.failed')}</p>
{:else if values}
	<div class="table-card">
		<table class="tbl" data-table="counters">
			<thead><tr><th scope="col">{i18n.t('counters.name')}</th><th scope="col">{i18n.t('counters.technical')}</th><th scope="col" class="n">{i18n.t('counters.value')}</th></tr></thead>
			{#each counterGroups as group (group.title)}
				<tbody>
					<tr class="grp"><th scope="rowgroup" colspan="3">{i18n.t(group.title)}</th></tr>
					{#each group.rows as row (row.name)}
						<tr><td>{i18n.t(row.label)}</td><td class="mono">{technicalName(row)}</td><td class="n" data-counter={row.name}>{counterText(row, values, i18n.locale, i18n.t)}</td></tr>
					{/each}
				</tbody>
			{/each}
		</table>
	</div>
{/if}
{#if runtime}
	<h2 class="section-title">{i18n.t('counters.runtime')}<Help name={i18n.t('counters.runtime')} text={i18n.t('counters.runtimeText')} /><LevelBadge level="developer" /></h2>
	<div class="runtime"><CodeBlock title={i18n.t('counters.runtime')} text={runtime} copyLabel={i18n.t('server.copy')} onCopy={copy} /></div>
{/if}

<style>
	.since { font-size: 12px; }
	/* The groups are one list: only the last row of the table has no line under it. */
	tbody:not(:last-child) tr:last-child td { border-bottom: 1px solid var(--line-soft); }
	.runtime :global(pre) { max-height: 320px; overflow: auto; }
</style>
