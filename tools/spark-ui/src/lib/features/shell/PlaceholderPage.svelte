<script lang="ts">
	import Hive from '$lib/design-system/components/Hive.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';

	interface Props {
		heading: MessageKey;
		sub?: MessageKey;
		// The wave of the new UI that builds this screen, such as UI-4.
		wave: string;
	}

	let { heading, sub, wave }: Props = $props();
	const i18n = useI18n();
</script>

<!-- A screen of a later wave: the real page head, and an honest note instead of buttons that do nothing. -->
<section class="page" data-placeholder={wave}>
	<div class="page-inner">
		<div class="page-head">
			<div>
				<h1 class="page-title">{i18n.t(heading)}</h1>
				{#if sub}<div class="page-sub">{i18n.t(sub)}</div>{/if}
			</div>
		</div>
		<div class="soon">
			<Hive rings={2} size={9} gap={2} width={92} height={84} lit={0.4} />
			<p>{i18n.t('placeholder.wave', { wave })}</p>
			<p>{i18n.t('placeholder.legacy')} <a href="/">{i18n.t('placeholder.openLegacy')}</a></p>
		</div>
	</div>
</section>

<style>
	.soon { margin-top: 48px; display: grid; justify-items: center; gap: 6px; text-align: center; }
	.soon p { color: var(--text-2); max-width: 460px; margin: 0; line-height: 1.75; }
	.soon :global(.hive) { margin-bottom: 12px; }
	.soon a { color: var(--accent); font-weight: 600; }
</style>
