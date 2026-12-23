<script lang="ts">
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { clock } from './message';
	import { useVoice } from './voice.svelte';

	// Inside the message box while the microphone is open: the time, how loud it is, and what will happen with the recording.
	let { onCancel }: { onCancel: () => void } = $props();
	const voice = useVoice();
	const i18n = useI18n();
	const BARS = 12;
	const working = $derived(voice.phase === 'working');
	const about = $derived(working ? i18n.t('voice.working') : voice.phase === 'starting' ? i18n.t('voice.opening') : i18n.t(voice.message ? 'voice.recordingMessage' : 'voice.recordingText'));
</script>

<div class="rec" data-voice={voice.phase}>
	<span class={['dot', working && 'busy']} aria-hidden="true"></span>
	{#if !working}
		<span class="time" role="timer" aria-label={i18n.t('voice.time')}>{clock(voice.seconds)}</span>
		<span class="meter" aria-hidden="true">
			{#each { length: BARS }, bar (bar)}<i class={[voice.level * BARS > bar && 'on']}></i>{/each}
		</span>
	{/if}
	<span class="about" role="status">{about}</span>
	<IconButton size="sm" icon="x" label={i18n.t('voice.cancel')} title={i18n.t('voice.cancelHint')} onclick={onCancel} />
</div>

<style>
	.rec { display: flex; align-items: center; gap: 10px; min-height: 36px; margin: 2px 2px 4px; padding-block: 3px; padding-inline: 12px 4px; border-radius: 12px; background: var(--danger-soft); font-size: 12.5px; }
	.dot { width: 9px; height: 9px; border-radius: 50%; background: var(--danger); flex: none; animation: pulse 1.4s ease-in-out infinite; }
	.dot.busy { background: var(--accent); }
	.time { font-variant-numeric: tabular-nums; font-weight: 600; direction: ltr; }
	.meter { display: inline-flex; align-items: center; gap: 2px; direction: ltr; flex: none; }
	.meter i { width: 3px; height: 14px; border-radius: 2px; background: var(--border); }
	.meter .on { background: var(--danger); }
	.about { flex: 1; min-width: 0; }
	@keyframes pulse { 50% { opacity: .35; } }
	@media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
	@media (forced-colors: active) { .meter .on { background: Highlight; } }
</style>
