<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import FormPopover from '$lib/design-system/components/FormPopover.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SuggestField from '$lib/design-system/components/SuggestField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { fold } from '$lib/design-system/motion';
	import { tip } from '$lib/design-system/tip';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { problemText } from './messages';
	import { expandTemplate, filesOf, nameOfUri, variablesOf } from './resources';
	import { useTools } from './tools.svelte';
	import type { McpResource, McpServer, McpTemplate } from './types';

	// The resources that the connected servers offer (5.7): look at one, or attach it to the next message.
	interface Props {
		open: boolean;
		// The message box, or the button of a server.
		anchor: HTMLElement | null;
		side?: 'top' | 'bottom';
		// The server to start from.
		server?: string;
		onOpenChange: (open: boolean) => void;
		onCloseFocus?: () => boolean;
	}

	let { open, anchor, side, server = '', onOpenChange, onCloseFocus }: Props = $props();
	const tools = useTools();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();

	let chosen = $state('');
	let previews = $state<Record<string, string>>({});
	let values = $state<Record<string, Record<string, string>>>({});
	let suggestions = $state<Record<string, string[]>>({});
	let busy = $state('');
	let asking: ReturnType<typeof setTimeout> | undefined;

	const servers = $derived(tools.servers.filter((item) => item.status === 'connected'));
	const current = $derived(servers.find((item) => item.id === chosen) ?? servers.find((item) => item.id === server) ?? servers.find((item) => item.resources?.length || item.templates?.length) ?? servers[0]);
	const options = $derived(servers.map((item) => ({ value: item.id, label: i18n.t('res.option', { name: item.name, what: counts(item) }) })));

	let was = false;
	$effect.pre(() => {
		if (open && !was) {
			chosen = '';
			previews = {};
			values = {};
			suggestions = {};
		}
		was = open;
	});

	function counts(item: McpServer): string {
		const parts: string[] = [];
		if (item.resources?.length) parts.push(i18n.t('mcp.countResources', { count: item.resources.length }));
		if (item.templates?.length) parts.push(i18n.t('mcp.countTemplates', { count: item.templates.length }));
		return parts.length ? new Intl.ListFormat(i18n.locale, { type: 'conjunction' }).format(parts) : i18n.t('res.noneShort');
	}

	const nameOf = (item: McpResource) => item.title || item.name || nameOfUri(item.uri);

	function about(item: McpResource): string {
		const type = item.mimeType ?? '';
		const kind = !type ? '' : /^text\/|json|xml|yaml|javascript/.test(type) ? i18n.t('res.text') : i18n.t('res.binary', { type });
		return [kind, item.size === undefined ? '' : formatBytes(i18n.locale, item.size)].filter(Boolean).join(', ');
	}

	function failed(reason: unknown) {
		toast.show(i18n.t('res.failed', { error: problemText(reason, i18n.t) }), { tone: 'error' });
	}

	async function preview(id: string, uri: string) {
		if (uri in previews) {
			const { [uri]: _, ...rest } = previews;
			previews = rest;
			return;
		}
		busy = uri;
		try {
			const { contents } = await api.readMcpResource(id, uri);
			const shown = contents.map((item) => item.text ?? i18n.t('res.binary', { type: item.mimeType ?? '' })).join('\n\n');
			previews = { ...previews, [uri]: shown.length > 20_000 ? shown.slice(0, 20_000) + '\n...' : shown || i18n.t('res.empty') };
		} catch (reason) {
			failed(reason);
		} finally {
			busy = '';
		}
	}

	async function attach(id: string, uri: string, name: string) {
		busy = uri;
		try {
			const files = filesOf((await api.readMcpResource(id, uri)).contents, name);
			if (files.length === 0) {
				toast.show(i18n.t('res.empty'), { tone: 'error' });
				return;
			}
			chat.incoming = [...chat.incoming, ...files];
			onOpenChange(false);
			toast.say(i18n.t('res.attached', { name }));
		} catch (reason) {
			failed(reason);
		} finally {
			busy = '';
		}
	}

	function attachTemplate(id: string, template: McpTemplate) {
		const uri = expandTemplate(template.uriTemplate, values[template.uriTemplate] ?? {});
		void attach(id, uri, nameOfUri(uri));
	}

	// Suggestions while typing, from servers that have them. Others refuse, and nothing shows.
	function typed(id: string, template: McpTemplate, name: string, value: string) {
		const key = template.uriTemplate;
		values = { ...values, [key]: { ...values[key], [name]: value } };
		clearTimeout(asking);
		asking = setTimeout(() => {
			api.completeMcp(id, { type: 'ref/resource', uri: key }, { name, value }).then(
				(answer) => (suggestions = { ...suggestions, [`${key} ${name}`]: answer.completion?.values ?? [] }),
				() => undefined
			);
		}, 250);
	}
</script>

<FormPopover {open} title={i18n.t('res.title')} {anchor} {side} width={560} {onOpenChange} {onCloseFocus}>
	<div class="callout info"><Icon name="info" /><div>{i18n.t('res.info')}</div></div>
	{#if current}
		<FormField label={i18n.t('res.server')}>
			{#snippet children({ id })}<Select {id} block {options} value={current.id} onchange={(value) => (chosen = value)} />{/snippet}
		</FormField>
		{#if current.resources?.length || current.templates?.length}
			<div class="res-list">
				{#each current.resources ?? [] as item, index (item.uri)}
					<div class="res">
						<span class="res-icon" aria-hidden="true"><Icon name={item.mimeType?.startsWith('image/') ? 'photo' : 'file'} /></span>
						<div class="res-text">
							<div class="rn"><bdi>{nameOf(item)}</bdi></div>
							<div class="rd" {...tip(item.description ?? item.uri)}><bdi>{item.uri}</bdi>{#if about(item)}{' \u00b7 '}{about(item)}{/if}</div>
						</div>
						<div class="inline-actions">
							<Button size="sm" variant="ghost" aria-expanded={item.uri in previews} aria-controls="{uid}-p{index}" aria-label={i18n.t('res.previewFor', { name: nameOf(item) })} disabled={busy === item.uri} onclick={() => void preview(current.id, item.uri)}>{i18n.t('res.preview')}</Button>
							<Button size="sm" aria-label={i18n.t('res.attachFor', { name: nameOf(item) })} disabled={busy === item.uri} onclick={() => void attach(current.id, item.uri, nameOf(item))}>{i18n.t('res.attach')}</Button>
						</div>
					</div>
					<!-- A long preview scrolls inside, and the keyboard must reach it. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					{#if item.uri in previews}<pre class="res-prev" id="{uid}-p{index}" dir="auto" tabindex="0" transition:fold>{previews[item.uri]}</pre>{/if}
				{/each}
				{#each current.templates ?? [] as template, index (template.uriTemplate)}
					{@const names = variablesOf(template.uriTemplate)}
					<div class="res-tpl">
						<div class="rn">{i18n.t('res.template', { name: template.title || template.name || template.uriTemplate })}</div>
						<div class="rd" {...tip(template.description)}><bdi>{template.uriTemplate}</bdi></div>
						{#each names as name, at (name)}
							<div class="input-row">
								<SuggestField variant="mono" spellcheck={false} placeholder={name} aria-label={i18n.t('res.valueFor', { name })} value={values[template.uriTemplate]?.[name] ?? ''} suggestions={suggestions[`${template.uriTemplate} ${name}`] ?? []} onType={(value) => typed(current.id, template, name, value)} />
								{#if at === names.length - 1}<Button size="sm" aria-label={i18n.t('res.attachFor', { name: template.title || template.name || template.uriTemplate })} disabled={!names.some((item) => values[template.uriTemplate]?.[item]?.trim())} onclick={() => attachTemplate(current.id, template)}>{i18n.t('res.attach')}</Button>{/if}
							</div>
						{/each}
						{#if names.length === 0}<div><Button size="sm" onclick={() => attachTemplate(current.id, template)}>{i18n.t('res.attach')}</Button></div>{/if}
					</div>
				{/each}
			</div>
		{:else}
			<p class="muted">{i18n.t('res.none')}</p>
		{/if}
	{:else}
		<p class="muted">{i18n.t('res.noServers')}</p>
		<div><Button onclick={() => (onOpenChange(false), void goto('#/tools/servers'))}>{i18n.t('res.toTools')}</Button></div>
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={() => onOpenChange(false)}>{i18n.t('common.close')}</Button>
	{/snippet}
</FormPopover>

<style>
	.res-list { display: grid; border: 1px solid transparent; border-radius: var(--r-s); overflow: hidden; background: var(--inner); }
	.res { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; }
	.res:not(:first-child) { border-top: 1px solid var(--line-soft); }
	.res-icon { width: 32px; height: 32px; border-radius: var(--r-s); display: grid; place-items: center; background: transparent; color: var(--text-2); border: 1px solid transparent; }
	.res-text { min-width: 0; }
	.rn { font-weight: 600; font-size: 14px; }
	.rd { font-size: 12px; color: var(--text-2); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.res-prev { max-height: 320px; overflow: auto; scrollbar-gutter: stable; overflow-wrap: anywhere; border-top: 1px solid var(--line-soft); background: transparent; }
	.res-tpl { display: grid; gap: 8px; padding: 12px 14px; }
	.res-tpl:not(:first-child) { border-top: 1px solid var(--line-soft); }
</style>
