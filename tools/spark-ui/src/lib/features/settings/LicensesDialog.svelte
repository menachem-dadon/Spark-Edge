<script lang="ts">
	import { base } from '$app/paths';
	import Button from '$lib/design-system/components/Button.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// What is in Spark Edge and under which license (wave UI-8.1). The list is built with the UI, so it needs no folder.
	interface LicensePart {
		name: string;
		version?: string;
		license: string;
		url?: string;
		text: string;
	}

	let { open = $bindable(false), folder, onReveal }: { open?: boolean; folder: string | null; onReveal: (folder: string) => void } = $props();
	const i18n = useI18n();
	let parts = $state<LicensePart[] | null>(null);
	let failed = $state(false);

	$effect(() => {
		if (!open || parts) return;
		failed = false;
		fetch(`${base}/licenses.json`)
			.then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
			.then((value: { parts?: LicensePart[] }) => (parts = value.parts ?? []))
			.catch(() => (failed = true));
	});
</script>

<Dialog bind:open size="large" title={i18n.t('about.licensesTitle')}>
	<p class="muted intro">{i18n.t('about.licensesIntro')}</p>
	{#if failed}
		<p class="muted" role="status">{i18n.t('about.licensesFailed')}</p>
	{:else if !parts}
		<p class="muted" role="status">{i18n.t('about.licensesLoading')}</p>
	{:else}
		<ul class="licenses" data-licenses>
			{#each parts as part (`${part.name}@${part.version ?? ''}`)}
				<li>
					<details>
						<summary>
							<bdi class="part-name">{part.name}</bdi>
							{#if part.version}<bdi class="muted part-version">{part.version}</bdi>{/if}
							<bdi class="part-license">{part.license}</bdi>
						</summary>
						{#if part.url}<p class="part-url"><a href={part.url} target="_blank" rel="noreferrer"><bdi>{part.url}</bdi></a></p>{/if}
						{#if part.text}
							<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
							<pre class="part-text" dir="ltr" tabindex="0">{part.text}</pre>
						{/if}
					</details>
				</li>
			{/each}
		</ul>
	{/if}
	{#snippet footer()}
		{#if folder}<Button icon="folder" onclick={() => onReveal(folder)}>{i18n.t('about.licensesFolder')}</Button>{/if}
		<Button variant="primary" onclick={() => (open = false)}>{i18n.t('common.close')}</Button>
	{/snippet}
</Dialog>

<style>
	.intro { margin: 0 0 12px; }
	.licenses { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
	.licenses summary { cursor: pointer; display: flex; gap: 8px; align-items: baseline; padding: 6px 4px; border-radius: var(--r-s); }
	.licenses summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
	.part-name { font-weight: 600; }
	.part-license { margin-inline-start: auto; font-family: var(--font-mono); font-size: 12px; }
	.part-url { margin: 4px 4px 8px; font-size: 12px; overflow-wrap: anywhere; }
	.part-text { margin: 0 4px 10px; max-height: 260px; overflow: auto; padding: 10px; border-radius: var(--r-s); background: var(--inner); border: 1px solid transparent; font-size: 12px; white-space: pre-wrap; }
</style>
