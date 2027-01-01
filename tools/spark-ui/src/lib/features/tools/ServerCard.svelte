<script lang="ts">
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { fold } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { useI18n } from '$lib/state/ui-scope';
	import { canAlwaysAllow } from './catalog';
	import { problemText, whyKey } from './messages';
	import ToolSwitch from './ToolSwitch.svelte';
	import { useTools } from './tools.svelte';
	import type { McpLogLine, McpServer, McpTool, Permission } from './types';

	// One MCP server: its state, its tools with their permissions, and its actions.
	interface Props {
		server: McpServer;
		onEdit: () => void;
		// The button stands for the place where the resources open.
		onResources: (button: HTMLElement) => void;
	}

	let { server, onEdit, onResources }: Props = $props();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	const SHOWN = 4;

	// null: a server that does not answer is open, so its problem shows. A click decides from then on.
	let choice = $state<boolean | null>(null);
	let all = $state(false);
	let busy = $state(false);
	let log = $state<McpLogLine[] | null>(null);
	let logOpen = $state(false);
	let now = $state(Date.now());

	// The general MCP switch of the Behavior tab can keep a server off.
	const on = $derived(server.enabled && tools.settings.behavior.mcp);
	const list = $derived(server.tools ?? []);
	const shown = $derived(all ? list : list.slice(0, SHOWN));
	const hidden = $derived(list.length - SHOWN);
	const open = $derived(choice ?? server.status === 'error');
	const address = $derived(server.kind === 'http' ? (server.url ?? '') : (server.command ?? ''));
	const permissions = $derived([
		{ value: 'ask' as const, label: i18n.t('tools.ask') },
		{ value: 'always' as const, label: i18n.t('tools.always') },
		{ value: 'block' as const, label: i18n.t('tools.block') }
	]);
	// "Always" on a tool that changes something still asks while the general rule is on, so the card says it.
	const stillAsks = $derived(shown.some((tool) => tool.permission === 'always' && !canAlwaysAllow(tool.kind, tools.settings.behavior.approve_changes)));

	$effect(() => {
		if (server.status !== 'error' || !open) return;
		const timer = setInterval(() => (now = Date.now()), 20_000);
		return () => clearInterval(timer);
	});

	const attempt = $derived.by(() => {
		if (!server.attempted) return '';
		const minutes = Math.floor(Math.max(0, now - server.attempted) / 60_000);
		if (minutes < 1) return i18n.t('tools.lastAttempt', { when: i18n.t('tools.justNow') });
		return i18n.t('tools.lastAttempt', { when: minutes < 60 ? i18n.t('tools.minutesAgo', { count: minutes }) : i18n.t('tools.hoursAgo', { count: Math.floor(minutes / 60) }) });
	});

	// A picture that tells the servers apart: files, a database, the internet, or the first letter of the name.
	const tile = $derived.by((): IconName | null => {
		const words = `${server.name} ${address}`.toLowerCase();
		if (/filesystem|files|folder|\u05e7\u05d1\u05e6\u05d9\u05dd/.test(words)) return 'folder';
		if (/sqlite|postgres|mysql|database|redis|mongo|\u05de\u05e1\u05d3 \u05e0\u05ea\u05d5\u05e0\u05d9\u05dd/.test(words)) return 'db';
		if (/search|fetch|browser|web|\u05d0\u05d9\u05e0\u05d8\u05e8\u05e0\u05d8/.test(words)) return 'globe';
		return null;
	});

	async function act(action: () => Promise<unknown>): Promise<boolean> {
		busy = true;
		try {
			await action();
			return true;
		} catch (reason) {
			toast.show(i18n.t('tools.saveFailed', { error: problemText(reason, i18n.t) }), { tone: 'error' });
			return false;
		} finally {
			busy = false;
		}
	}

	const permit = (tool: McpTool, permission: Permission) => void act(() => tools.setPermission(server.id, tool.name, permission));

	async function remove() {
		const { id, name } = server;
		if (!(await act(() => tools.remove(id)))) return;
		toast.show(i18n.t('tools.removed', { name }), {
			undo: () =>
				void tools
					.restore(id)
					.then(() => toast.say(i18n.t('tools.restored', { name })))
					.catch((reason: unknown) => toast.show(i18n.t('tools.saveFailed', { error: problemText(reason, i18n.t) }), { tone: 'error' }))
		});
	}

	async function refresh() {
		busy = true;
		try {
			const next = await tools.reconnect(server.id);
			now = Date.now();
			if (next.status === 'connected') toast.show(i18n.t('tools.refreshed', { name: server.name }));
			else if (next.status === 'error') toast.show(i18n.t('tools.stillDown'), { tone: 'error' });
		} catch (reason) {
			toast.show(i18n.t('tools.saveFailed', { error: problemText(reason, i18n.t) }), { tone: 'error' });
		} finally {
			busy = false;
		}
	}

	async function showLog() {
		try {
			log = (await api.getMcpLog(server.id)).lines;
			logOpen = true;
		} catch (reason) {
			toast.show(i18n.t('tools.logFailed', { error: problemText(reason, i18n.t) }), { tone: 'error' });
		}
	}

	const time = (at: number) => new Date(at).toLocaleTimeString(i18n.locale === 'he' ? 'he-IL' : 'en-US');
</script>

{#snippet toolRow(tool: McpTool)}
		<div class="tool-row" data-tool={tool.name}>
			<div class="tool-text">
				<div class="tn">
					{#if tool.title && tool.title !== tool.name}<bdi>{tool.title}</bdi>{/if}<code>{tool.name}</code>
					{#if tool.kind === 'files'}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.changesFiles')}</span>{:else if tool.kind === 'act'}<span class="warn-chip"><Icon name="alert" />{i18n.t('tools.actsForYou')}</span>{/if}
				</div>
				{#if tool.description}<div class="td" dir="auto" {...tip(tool.description)}>{tool.description}</div>{/if}
			</div>
			<Segmented size="sm" options={permissions} value={tool.permission} label={i18n.t('tools.permissionFor', { name: tool.title || tool.name })} onchange={(value) => permit(tool, value)} />
		</div>
{/snippet}

{#snippet actions()}
	<Menu label={i18n.t('tools.moreFor', { name: server.name })}>
		{#snippet trigger({ props })}<IconButton {...props} size="sm" icon="dots" label={i18n.t('tools.moreFor', { name: server.name })} />{/snippet}
		<MenuItem icon="edit" onSelect={onEdit}>{i18n.t('tools.edit')}</MenuItem>
		<MenuItem icon="list" onSelect={() => void showLog()}>{i18n.t('tools.log')}</MenuItem>
		<MenuItem icon="trash" danger onSelect={() => void remove()}>{i18n.t('tools.remove')}</MenuItem>
	</Menu>
{/snippet}

<section class="srv" aria-labelledby="{uid}-name" data-server={server.id}>
	<div class="srv-head">
		<span class="app-tile" aria-hidden="true">{#if tile}<Icon name={tile} />{:else}<bdi>{[...server.name][0]?.toUpperCase() ?? ''}</bdi>{/if}</span>
		<div class="srv-text">
			<h2 class="srv-name" id="{uid}-name"><bdi>{server.name}</bdi></h2>
			<div class="srv-sub"><span class="tag">{i18n.t(server.kind === 'http' ? 'tools.kindHttp' : 'tools.kindStdio')}</span><code {...tip(address)}>{address}</code></div>
		</div>
		<span role="status">
			{#if !on}<span class="pill pill-off">{i18n.t('tools.off')}</span>
			{:else if server.status === 'connected'}<span class="pill pill-live"><span class="d"></span>{i18n.t('tools.connected', { count: list.length })}</span>
			{:else if server.status === 'error'}<span class="pill pill-miss"><Icon name="alert" />{i18n.t('tools.notAnswering')}</span>
			{:else}<span class="pill pill-info"><span class="d"></span>{i18n.t('tools.connecting')}</span>{/if}
		</span>
		<div class="srv-ctrl">
			<ToolSwitch checked={on} aria-label={i18n.t('tools.serverActive', { name: server.name })} onToggle={async (value) => {
				try { await tools.setSource('mcp:' + server.id, value); } catch (reason) {
					toast.show(i18n.t('tools.saveFailed', { error: problemText(reason, i18n.t) }), { tone: 'error' });
					throw reason;
				}
			}} />
			{#if on}
				<IconButton size="sm" icon="down" class="srv-toggle" aria-expanded={open} aria-controls="{uid}-body" label={i18n.t(server.status === 'error' ? 'tools.showError' : 'tools.showTools', { name: server.name })} onclick={() => (choice = !open)} />
			{:else}
				{@render actions()}
			{/if}
		</div>
	</div>
	{#if on && open}
		<div class="srv-body" id="{uid}-body" transition:fold>
			{#if server.status === 'error'}
				<div class="srv-err">
					<div class="callout err">
						<Icon name="alert" />
						<div class="grow">{i18n.t(whyKey(server.reason))}{#if attempt}{' '}{attempt}{/if}{#if server.detail}<code class="detail">{server.detail}</code>{/if}</div>
						<Button size="sm" disabled={busy} onclick={() => void refresh()}>{i18n.t('tools.retry')}</Button>
					</div>
				</div>
			{:else if server.status === 'connected' && list.length === 0}
				<p class="muted srv-none">{i18n.t('tools.noTools')}</p>
			{/if}
			{#each list.slice(0, SHOWN) as tool (tool.name)}{@render toolRow(tool)}{/each}
			{#if all}<div class="rest" transition:fold>{#each list.slice(SHOWN) as tool (tool.name)}{@render toolRow(tool)}{/each}</div>{/if}
			{#if stillAsks}<p class="muted srv-note"><Icon name="shield" />{i18n.t('tools.alwaysStillAsks')}</p>{/if}
			<div class="srv-foot">
				{#if hidden > 0}<LinkButton aria-expanded={all} onclick={() => (all = !all)}>{all ? i18n.t('tools.lessTools') : i18n.t('tools.moreTools', { count: hidden })}</LinkButton>{/if}
				{#if server.resources?.length}<span>{i18n.t('tools.resourcesCount', { count: server.resources.length })}</span>{/if}
				{#if server.templates?.length}<span>{i18n.t('tools.templatesCount', { count: server.templates.length })}</span>{/if}
				{#if server.prompts?.length}<span>{i18n.t('tools.promptsCount', { count: server.prompts.length })}</span>{/if}
				<span class="grow"></span>
				{#if server.resources?.length || server.templates?.length}<LinkButton iconEnd="next" onclick={(event) => onResources(event.currentTarget as HTMLElement)}>{i18n.t('tools.browseResources')}</LinkButton>{/if}
				<IconButton size="sm" icon="list" label={i18n.t('tools.log')} onclick={() => void showLog()} />
				<IconButton size="sm" icon="refresh" label={i18n.t('tools.refresh')} disabled={busy} onclick={() => void refresh()} />
				<IconButton size="sm" icon="edit" label={i18n.t('tools.edit')} onclick={onEdit} />
				<IconButton size="sm" icon="trash" label={i18n.t('tools.remove')} disabled={busy} onclick={() => void remove()} />
			</div>
		</div>
	{/if}
</section>

<Dialog bind:open={logOpen} size="large" title={`${i18n.t('tools.log')} \u00b7 ${server.name}`}>
	{#if log?.length}
		<!-- A long log scrolls inside, and the keyboard must reach it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<pre class="log" tabindex="0">{#each log as line, index (index)}<span class={[line.level === 'error' && 'bad']}>{time(line.at)} {line.text}{'\n'}</span>{/each}</pre>
	{:else}
		<p class="muted">{i18n.t('tools.logEmpty')}</p>
	{/if}
</Dialog>

<style>
	.srv { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); overflow: hidden; }
	.srv-head { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto auto; gap: 14px; align-items: center; padding-block: 14px; padding-inline: 14px 16px; }
	.srv-name { margin: 0; font: inherit; font-weight: 600; font-size: 14px; }
	.srv-sub { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-top: 4px; font-size: 12px; color: var(--text-2); }
	.srv-sub .tag { flex: none; }
	.srv-sub code { font: 12px var(--font-mono); direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
	.srv-head .pill :global(svg.i) { width: 13px; height: 13px; }
	.srv-ctrl { display: flex; align-items: center; gap: 6px; }
	.srv-ctrl :global(.srv-toggle svg.i) { transition: rotate var(--m-fast) var(--ease); }
	.srv-ctrl :global(.srv-toggle[aria-expanded="true"] svg.i) { rotate: 180deg; }
	.srv-body { border-top: 1px solid var(--line-soft); }
	.srv-err { padding: 12px 16px; }
	.srv-none { margin: 0; padding: 12px 18px; font-size: 13px; }
	.detail { display: block; margin-top: 4px; font: 12px/1.5 var(--font-mono); direction: ltr; text-align: start; unicode-bidi: isolate; color: var(--text-2); overflow-wrap: anywhere; }
	.tool-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding-block: 10px; padding-inline: 16px 18px; }
	.tool-row + .tool-row, .rest > .tool-row { border-top: 1px solid var(--line-soft); }
	.tn { font-size: 14px; font-weight: 600; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
	.tn code { font: 12px var(--font-mono); color: var(--text-2); font-weight: 400; direction: ltr; unicode-bidi: isolate; overflow-wrap: anywhere; }
	.td { font-size: 13px; color: var(--text-2); margin-top: 1px; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.srv-note { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 18px; border-top: 1px solid var(--line-soft); font-size: 12px; }
	.srv-note :global(svg.i) { width: 14px; height: 14px; }
	.srv-foot { display: flex; align-items: center; gap: 14px; padding: 10px 16px; border-top: 1px solid var(--line-soft); background: transparent; font-size: 13px; color: var(--text-2); }
	.srv-foot .grow { flex: 1; }
	.log { margin: 0; padding: 12px 14px; border-radius: var(--r-s); background: var(--code-bg); font: 12px/1.6 var(--font-mono); direction: ltr; text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60vh; overflow: auto; scrollbar-gutter: stable; }
	.log .bad { color: var(--danger); }
</style>
