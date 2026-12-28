<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import LevelSlider from '$lib/design-system/components/LevelSlider.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { reducedMotion, springs, type SpringName } from '$lib/design-system/motion';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import SpringCard from './SpringCard.svelte';

	// The springs of the app, to feel them and to tune them before they reach every screen (wave UI-14).
	const i18n = useI18n();
	const copied = useCopied();

	const cards: { name: SpringName; title: MessageKey; description: MessageKey; max?: number }[] = [
		{ name: 'snappy', title: 'gallery.springSnappy', description: 'gallery.springSnappyDesc' },
		{ name: 'smooth', title: 'gallery.springSmooth', description: 'gallery.springSmoothDesc' },
		{ name: 'lively', title: 'gallery.springLively', description: 'gallery.springLivelyDesc' },
		{ name: 'thumb', title: 'gallery.springThumb', description: 'gallery.springThumbDesc', max: 3000 }
	];

	const stops = $derived([
		{ value: 'low', label: i18n.t('gallery.springLow') },
		{ value: 'medium', label: i18n.t('gallery.springMedium') },
		{ value: 'high', label: i18n.t('gallery.springHigh') }
	]);
	let level = $state('medium');
	let open = $state(false);

	function copy() {
		const text = cards.map(({ name }) => `${name} ${springs[name].stiffness}/${springs[name].damping}`).join(', ');
		navigator.clipboard.writeText(text).then(
			() => copied.mark(),
			() => undefined
		);
	}
</script>

{#if reducedMotion()}<p class="callout info" role="status">{i18n.t('gallery.motionReduced')}</p>{/if}
<div class="springs">
	{#each cards as card (card.name)}
		<SpringCard name={card.name} title={i18n.t(card.title)} description={i18n.t(card.description)} maxStiffness={card.max}>
			{#if card.name === 'thumb'}
				<LevelSlider label={i18n.t('gallery.springTry')} {stops} value={level} defaultLabel="" resetLabel="" canReset={false} onChange={(value) => (level = value)} onReset={() => undefined} />
			{/if}
		</SpringCard>
	{/each}
	<div class="card stage">
		<div class="row"><b>{i18n.t('gallery.springPanel')}</b><Button size="sm" aria-pressed={open} onclick={() => (open = !open)}>{i18n.t('gallery.springPlay')}</Button></div>
		<p>{i18n.t('gallery.springPanelDesc')}</p>
		<div class="screen" aria-hidden="true"><div class={['panel', open && 'open']}><i></i><i></i><i></i></div></div>
		<Button icon={copied.icon()} onclick={copy}>{i18n.t('gallery.springCopy')}</Button>
	</div>
</div>

<style>
	.springs { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
	.stage { display: grid; gap: 12px; align-content: start; justify-items: start; }
	.row { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
	p { margin: 0; font-size: 13px; line-height: 1.55; color: var(--text-2); }
	.callout { margin-bottom: 12px; }
	.screen { width: 100%; height: 180px; border: 1px solid var(--border); border-radius: var(--r-s); background: var(--layer); overflow: clip; }
	.panel { width: 45%; height: 100%; display: grid; align-content: start; gap: 10px; padding: 14px; background: var(--surface); border-inline-end: 1px solid var(--border); translate: -101% 0; transition: translate var(--m-snappy) var(--spring-snappy); }
	.panel:dir(rtl) { translate: 101% 0; }
	.panel.open { translate: 0 0; transition: translate var(--m-smooth) var(--spring-smooth); }
	.panel i { display: block; height: 10px; border-radius: 999px; --corner: round; background: var(--fill); }
</style>
