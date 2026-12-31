<script lang="ts">
	import type { LibraryModel } from '$lib/api/types';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { tip } from '$lib/design-system/tip';
	import { formatBytes } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import '$lib/i18n/messages/he-help';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { capabilitiesOf, paramsOf, quantOf, type Capabilities } from './model-info';
	import { fileNameOf } from './model-names';
	import ParamTags from './ParamTags.svelte';
	import PartButton from './PartButton.svelte';
	import { contextLabel } from './profile';

	// What the model can do, and what it is made of. It says what the file supports, not what is loaded or turned on now: that is in
	// the cards beside it.
	let { model, actions }: { model: LibraryModel; actions: ModelActions } = $props();
	const i18n = useI18n();
	const level = useLevel();

	const all: { id: keyof Capabilities; icon: IconName; name: MessageKey; about: MessageKey }[] = [
		{ id: 'vision', icon: 'eye', name: 'model.capVision', about: 'can.vision' },
		{ id: 'audio', icon: 'mic', name: 'model.capAudio', about: 'can.audio' },
		{ id: 'tools', icon: 'tool', name: 'model.capTools', about: 'can.tools' },
		{ id: 'reasoning', icon: 'brain', name: 'model.capReasoning', about: 'can.reasoning' },
		{ id: 'mtp', icon: 'bolt', name: 'model.capMtp', about: 'can.mtp' }
	];
	const caps = $derived(capabilitiesOf(model));
	// MTP is a way to write faster, for whoever changes how the engine works.
	const can = $derived(all.filter(({ id }) => caps[id] && (id !== 'mtp' || level.atLeast('advanced'))));
	const params = $derived(paramsOf(model));
	const quant = $derived(model.metadata?.quant || quantOf(model.path));
	const context = $derived(model.metadata?.context_length ?? 0);
</script>

<div class="card abilities" data-abilities>
	<h3>{i18n.t('can.title')} <Help name={i18n.t('can.title')} text={i18n.t('can.help')} /></h3>
	<p class="short">{i18n.t('can.short')}</p>
	<ul>
		{#if model.purpose}
			<li><span class="cap"><Icon name="search" /></span><span><b>{i18n.t(model.purpose === 'rerank' ? 'model.rerank' : 'model.embedding')}</b> <span class="about">{i18n.t(model.purpose === 'rerank' ? 'can.rerank' : 'can.embedding')}</span></span></li>
		{:else}
			<li><span class="cap"><Icon name="chat" /></span><span><b>{i18n.t('can.textName')}</b> <span class="about">{i18n.t('can.text')}</span></span></li>
		{/if}
		{#each can as item (item.id)}<li data-can={item.id}><span class="cap {item.id}"><Icon name={item.icon} /></span><span><b>{i18n.t(item.name)}</b> <span class="about">{i18n.t(item.about)}</span></span></li>{/each}
		{#if model.part}<li><span class="cap missing"><Icon name="plus" /></span><PartButton {model} /></li>{/if}
	</ul>
	<div class="kv">
		{#if params.total}<div><span class="k">{i18n.t('can.params')}</span><span class="vals"><ParamTags {params} /></span></div>{/if}
		{#if context}<div><span class="k">{i18n.t('can.context')}</span><span><bdi>{contextLabel(context)}</bdi></span></div>{/if}
		{#if quant}<div><span class="k" {...tip(i18n.t('model.tagQuant'))}>{i18n.t('can.quant')}</span><span><bdi>{quant}</bdi></span></div>{/if}
		<div><span class="k">{i18n.t('can.size')}</span><span><bdi>{formatBytes(i18n.locale, model.size_bytes)}</bdi></span></div>
	</div>
	<!-- The whole file name, since the shown name is shorter. The advanced level shows where it is. -->
	{#if level.atLeast('advanced')}
		<div class="path-chip"><span {...tip(model.path)}>{model.path}</span><IconButton icon="copy" label={i18n.t('page.copyPath')} onclick={() => void actions.copyPath(model.path)} /></div>
	{:else}
		<div class="path-chip file-chip"><span {...tip(fileNameOf(model.path))}>{fileNameOf(model.path)}</span></div>
	{/if}
</div>

<style>
	.abilities { display: flex; flex-direction: column; }
	.short { margin: -6px 0 0; font-size: 13px; line-height: 1.55; color: var(--text-2); }
	ul { list-style: none; margin: 14px 0 0; padding: 0; display: grid; gap: 8px; font-size: 13px; }
	li { display: flex; align-items: center; gap: 10px; line-height: 1.45; }
	li b { font-weight: 600; }
	.about { color: var(--text-2); }
	.about::before { content: "\00b7\00a0"; }
	.cap { flex: none; width: 26px; height: 26px; }
	.cap :global(svg.i) { width: 14px; height: 14px; }
	.missing { border: 1px dashed var(--control-border); background: none; }
	.kv { display: grid; gap: 8px; margin-block: 16px 14px; padding-top: 14px; border-top: 1px solid var(--line-soft); font-size: 13px; }
	.kv > div { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 22px; }
	.k { flex: none; color: var(--text-2); }
	.vals { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
	.path-chip { align-self: stretch; display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; margin-top: auto; font: 12px var(--font-mono); color: var(--text-2); background: var(--surface-2); padding-block: 3px; padding-inline: 8px 4px; border-radius: var(--r-s); direction: ltr; }
	.path-chip span { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.path-chip :global(.icon-btn) { flex: none; width: 24px; height: 24px; }
	.path-chip :global(.icon-btn svg.i) { width: 13px; height: 13px; }
	.file-chip { padding-inline: 8px; line-height: 24px; }
</style>
