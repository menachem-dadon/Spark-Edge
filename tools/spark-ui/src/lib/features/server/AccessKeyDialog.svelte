<script lang="ts">
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText } from '$lib/files';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Creates an access key and shows it once. Spark Edge keeps only a fingerprint of it, so it cannot show it again.
	interface Props {
		open: boolean;
		// The key is needed to open the API to the network, which happens right after it is made.
		forNetwork: boolean;
		onCreated: () => void;
	}

	let { open = $bindable(false), forNetwork, onCreated }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const copied = useCopied();

	let name = $state('');
	let key = $state('');
	let problem = $state('');
	let busy = $state(false);

	const first = $derived((live.access?.keys.length ?? 0) === 0);

	let was = false;
	$effect.pre(() => {
		if (open !== was) name = key = problem = '';
		was = open;
	});

	async function create() {
		if (busy || !name.trim()) return;
		busy = true;
		problem = '';
		try {
			const result = await api.createAccessKey(name.trim());
			key = result.key;
			live.apply('access', result.access);
			onCreated();
		} catch (reason) {
			problem = errorText(describeError(reason, i18n.locale));
		} finally {
			busy = false;
		}
	}

	async function copy() {
		if (!(await copyText(key))) return toast.show(i18n.t('server.copyFailed'), { tone: 'error' });
		copied.mark();
		toast.say(i18n.t('server.keyCopied'));
	}
</script>

<Dialog bind:open size={key ? 'medium' : 'small'} title={key ? i18n.t('server.keyReady', { name: name.trim() }) : i18n.t('server.keyNew')}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="key" /></span>{/snippet}
	{#if key}
		<div class="callout ok" role="status"><Icon name="check" /><div>{i18n.t('server.keyOnce')}</div></div>
		<div class="input-row">
			<TextField variant="mono" readonly value={key} aria-label={i18n.t('server.keyReady', { name: name.trim() })} onfocus={(event) => event.currentTarget.select()} />
			<Button icon={copied.icon()} onclick={() => void copy()}>{i18n.t('server.keyCopy')}</Button>
		</div>
	{:else}
		{#if forNetwork}<div class="callout info"><Icon name="info" /><div>{i18n.t('server.keyForLan')}</div></div>{/if}
		<FormField label={i18n.t('server.keyName')} hint={i18n.t('server.keyNameHint')}>
			{#snippet children({ id, hintId })}
				<TextField {id} maxlength={100} aria-describedby={hintId} placeholder={i18n.t('server.keyNamePlaceholder')} bind:value={name} onkeydown={(event) => event.key === 'Enter' && void create()} />
			{/snippet}
		</FormField>
		{#if first}<div class="callout"><Icon name="alert" /><div>{i18n.t('server.keyFirst')}</div></div>{/if}
		{#if problem}<div class="callout err" role="alert"><Icon name="alert" /><div>{problem}</div></div>{/if}
	{/if}
	{#snippet footer()}
		{#if key}
			<Button variant="primary" onclick={() => (open = false)}>{i18n.t('server.keyDone')}</Button>
		{:else}
			<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button>
			<Button variant="primary" disabled={busy || !name.trim()} onclick={() => void create()}>{i18n.t('server.keyMake')}</Button>
		{/if}
	{/snippet}
</Dialog>
