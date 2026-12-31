<script lang="ts">
	import AgentMark from './AgentMark.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { descriptionOf, metaOf, offerOf } from './agents';
	import type { Agent, AgentSupport } from './types';

	// One agent: whether it is installed, how well it is supported, and the one thing to do with it.
	interface Props {
		agent: Agent;
		// The model of the saved configuration.
		connected: string;
		onOpen: (agent: Agent) => void;
		onDetails: () => void;
	}

	let { agent, connected, onOpen, onDetails }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();

	const support: Record<AgentSupport, { pill: string; text: 'agents.supported' | 'agents.experimental' | 'agents.export' | 'agents.manual' }> = {
		supported: { pill: 'pill-live', text: 'agents.supported' },
		experimental: { pill: 'pill-warn', text: 'agents.experimental' },
		export: { pill: 'pill-info', text: 'agents.export' },
		manual: { pill: 'pill-off', text: 'agents.manual' }
	};
	const offer = $derived(offerOf(agent));
	const description = $derived(descriptionOf(agent));
	const about = $derived(description && explain(description));
</script>

<div class="acard" data-agent={agent.id}>
	<div class="acard-head">
		<AgentMark id={agent.id} />
		<div class="grow"><h3 class="acard-name"><bdi>{agent.name}</bdi></h3><div class="acard-meta">{metaOf(agent, i18n.t)}</div></div>
		<span class={['pill', support[agent.support].pill]}>{i18n.t(support[agent.support].text)}</span>
	</div>
	<p class="desc">{#if about}{about.short ?? about.help}{#if about.short && about.help}{' '}<Help name={agent.name} text={about.help} />{/if}{/if}</p>
	<div class="acard-foot">
		{#if offer === 'address'}
			<Button size="sm" icon="server" onclick={onDetails}>{i18n.t('agents.toDetails')}</Button>
		{:else if offer === 'connect'}
			<Button size="sm" variant="primary" icon="link" aria-label={i18n.t('agents.connectFor', { agent: agent.name })} onclick={() => onOpen(agent)}>{i18n.t('agents.connect')}</Button>
		{:else if offer === 'export' && agent.installed}
			<Button size="sm" icon="download" aria-label={i18n.t('agents.exportFor', { agent: agent.name })} onclick={() => onOpen(agent)}>{i18n.t('agents.export')}</Button>
		{/if}
		{#if !agent.installed}
			<Button size="sm" icon="external" href={agent.install_url} aria-label={i18n.t('agents.installFor', { agent: agent.name })}>{i18n.t('agents.install')}</Button>
			{#if offer === 'export'}<Button size="sm" variant="ghost" aria-label={i18n.t('agents.exportFor', { agent: agent.name })} onclick={() => onOpen(agent)}>{i18n.t('agents.export')}</Button>{/if}
		{/if}
		{#if offer !== 'address'}<IconButton size="sm" icon="info" label={i18n.t('agents.detectionDetails')} onclick={onDetails} />{/if}
		{#if connected}<span class="pill pill-info">{i18n.t('agents.connectedTo', { model: connected })}</span>{/if}
	</div>
</div>
