<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { problemText, whyKey } from './messages';
	import { readServers } from './servers-file';
	import { useTools } from './tools.svelte';
	import type { McpServer, McpServerInput, McpTestResult } from './types';

	// Adds or edits one MCP server (5.2 to 5.6): a local command or an address, with a test before saving. The values of variables
	// and headers stay on the manager, so a saved one shows empty and an empty field keeps it.
	interface Props {
		open: boolean;
		server: McpServer | null;
	}

	interface Pair {
		name: string;
		value: string;
		saved: boolean;
	}

	let { open = $bindable(false), server }: Props = $props();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	const AUTH = 'Authorization';
	const isAuth = (name: string) => name.trim().toLowerCase() === AUTH.toLowerCase();

	let name = $state('');
	let kind = $state<'stdio' | 'http'>('stdio');
	let command = $state('');
	let directory = $state('');
	let environment = $state<Pair[]>([]);
	let url = $state('');
	let auth = $state('');
	let authSaved = $state(false);
	let headers = $state<Pair[]>([]);
	let rowParams = $state<Record<string, string>>({});
	let json = $state('');
	let jsonOpen = $state(false);
	let filled = $state('');
	let result = $state<McpTestResult | null>(null);
	let problem = $state('');
	let testing = $state<AbortController | null>(null);
	let saving = $state(false);

	const kinds = $derived([
		{ value: 'stdio' as const, label: i18n.t('tools.kindStdio') },
		{ value: 'http' as const, label: i18n.t('tools.kindHttp') }
	]);
	const pasted = $derived(jsonOpen && json.trim() ? readServers(json) : null);
	const many = $derived((pasted?.length ?? 0) > 1);
	const urlValid = $derived(validUrl(url));
	const invalidUrl = $derived(kind === 'http' && url.trim() !== '' && !urlValid);
	const testable = $derived(!many && (kind === 'stdio' ? command.trim() !== '' : urlValid));
	const ready = $derived(many || (name.trim() !== '' && testable));
	const found = $derived.by(() => {
		if (!result?.ok) return '';
		const parts = [i18n.t('mcp.countTools', { count: result.tools })];
		if (result.resources) parts.push(i18n.t('mcp.countResources', { count: result.resources }));
		if (result.templates) parts.push(i18n.t('mcp.countTemplates', { count: result.templates }));
		if (result.prompts) parts.push(i18n.t('mcp.countPrompts', { count: result.prompts }));
		return i18n.t('mcp.testOk', { what: new Intl.ListFormat(i18n.locale, { type: 'conjunction' }).format(parts) });
	});

	// The form starts from the saved server, or empty. Later changes of the live state do not touch what is being typed.
	let was = false;
	$effect.pre(() => {
		if (open && !was) fill(server);
		if (!open && was) testing?.abort();
		was = open;
	});

	function fill(from: McpServer | null) {
		const pair = (saved: string): Pair => ({ name: saved, value: '', saved: true });
		name = from?.name ?? '';
		kind = from?.kind ?? 'stdio';
		command = from?.command ?? '';
		directory = from?.directory ?? '';
		environment = (from?.environment ?? []).map(pair);
		url = from?.url ?? '';
		auth = '';
		authSaved = (from?.headers ?? []).some(isAuth);
		headers = (from?.headers ?? []).filter((item) => !isAuth(item)).map(pair);
		rowParams = Object.fromEntries((from?.tools ?? []).map((tool) => [tool.name, tool.row_param]));
		json = filled = problem = '';
		jsonOpen = false;
		result = null;
	}

	// One pasted server fills the form, so what will run shows before it is added.
	function paste() {
		filled = '';
		const only = readServers(json);
		if (!only || only.length !== 1 || !only[0]) return;
		const from = only[0];
		const pairs = (source: Record<string, string | null> | undefined): Pair[] => Object.entries(source ?? {}).map(([key, value]) => ({ name: key, value: value ?? '', saved: false }));
		if (from.name) name = from.name;
		kind = from.kind ?? 'stdio';
		command = from.command ?? '';
		directory = from.directory ?? '';
		environment = pairs(from.environment);
		url = from.url ?? '';
		const list = pairs(from.headers);
		auth = list.find((item) => isAuth(item.name))?.value ?? '';
		headers = list.filter((item) => !isAuth(item.name));
		authSaved = false;
		filled = from.name || name;
		touched();
	}

	function validUrl(value: string): boolean {
		const text = value.trim();
		if (text.length > 4000 || !/^https?:\/\/[^/]/i.test(text) || /[\s\\]/.test(text)) return false;
		try {
			const address = new URL(text);
			return Boolean(address.hostname && !address.username && !address.password);
		} catch {
			return false;
		}
	}

	function touched() {
		result = null;
		problem = '';
	}

	function values(pairs: readonly Pair[]): Record<string, string | null> {
		return Object.fromEntries(pairs.filter((item) => item.name.trim()).map((item) => [item.name.trim(), item.saved && item.value === '' ? null : item.value]));
	}

	function input(): McpServerInput {
		const base: McpServerInput = { name: name.trim(), kind };
		if (kind === 'stdio') return { ...base, command: command.trim(), directory: directory.trim(), environment: values(environment) };
		const all = values(headers);
		if (auth.trim()) all[AUTH] = auth.trim();
		else if (authSaved) all[(server?.headers ?? []).find(isAuth) ?? AUTH] = null;
		return { ...base, url: url.trim(), headers: all };
	}

	async function test() {
		touched();
		const controller = new AbortController();
		testing = controller;
		try {
			const answer = await api.testMcpServer(server ? { ...input(), id: server.id } : { ...input(), name: name.trim() || 'test' }, controller.signal);
			if (!controller.signal.aborted) result = answer;
		} catch (reason) {
			if (!controller.signal.aborted) problem = problemText(reason, i18n.t);
		} finally {
			if (testing === controller) testing = null;
		}
	}

	async function save() {
		if (!ready || saving) return;
		saving = true;
		problem = '';
		try {
			if (many) {
				const answer = await tools.import(JSON.parse(json));
				const skipped = answer.skipped.length ? i18n.t('tools.importSkipped', { count: answer.skipped.length, names: answer.skipped.map((item) => item.name).join(', ') }) : '';
				const added = answer.added.length ? i18n.t('tools.imported', { count: answer.added.length, file: 'JSON' }) : '';
				toast.show([added, skipped].filter(Boolean).join(' '), answer.added.length ? {} : { tone: 'error' });
			} else if (server) {
				const params = Object.fromEntries(Object.entries(rowParams).map(([tool, value]) => [tool, value.trim()]));
				await tools.update(server.id, { ...input(), row_params: params });
				toast.say(i18n.t('mcp.saved', { name: name.trim() }));
			} else {
				await tools.add({ ...input(), enabled: true });
				toast.say(i18n.t('mcp.added', { name: name.trim() }));
			}
			open = false;
		} catch (reason) {
			problem = reason instanceof ApiError || reason instanceof Error ? problemText(reason, i18n.t) : String(reason);
		} finally {
			saving = false;
		}
	}
</script>

{#snippet pairs(list: Pair[], text: { name: string; value: string; remove: string }, secret: boolean, onRemove: (index: number) => void)}
	<div class="kv-rows">
		{#each list as pair, index (pair)}
			<div class="input-row">
				<TextField variant="mono" aria-label={text.name} readonly={pair.saved} bind:value={pair.name} oninput={touched} />
				<TextField variant="mono" type={secret ? 'password' : 'text'} autocomplete="off" aria-label="{text.value} {pair.name}" placeholder={pair.saved ? i18n.t('mcp.kept') : undefined} bind:value={pair.value} oninput={touched} />
				<IconButton size="sm" icon="x" label="{text.remove} {pair.name}" onclick={() => onRemove(index)} />
			</div>
		{/each}
	</div>
{/snippet}

<Dialog bind:open title={server ? i18n.t('mcp.editTitle', { name: server.name }) : i18n.t('mcp.addTitle')}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="plug" /></span>{/snippet}
	<FormField label={i18n.t('mcp.name')}>
		{#snippet children({ id })}<TextField {id} maxlength={100} placeholder={i18n.t('mcp.namePlaceholder')} bind:value={name} />{/snippet}
	</FormField>
	<div class="fld">
		<span class="lbl" id="{uid}-how">{i18n.t('mcp.how')}</span>
		<Segmented options={kinds} bind:value={kind} labelledby="{uid}-how" onchange={touched} />
		<div class="stack">
			{#if kind === 'stdio'}
				<FormField label={i18n.t('mcp.command')} hint={i18n.t('mcp.commandHint')}>
					{#snippet children({ id, hintId })}<TextField {id} variant="mono" spellcheck={false} aria-describedby={hintId} placeholder={'npx -y @modelcontextprotocol/server-filesystem D:\\Projects'} bind:value={command} oninput={touched} />{/snippet}
				</FormField>
				<div class="fld" role="group" aria-labelledby="{uid}-env">
					<span class="lbl" id="{uid}-env">{i18n.t('mcp.environment')}</span>
					{@render pairs(environment, { name: i18n.t('mcp.variableName'), value: i18n.t('mcp.variableValue'), remove: i18n.t('mcp.variableRemove') }, false, (index) => {
						environment.splice(index, 1);
						touched();
					})}
					<div><Button size="sm" variant="ghost" icon="plus" onclick={() => environment.push({ name: '', value: '', saved: false })}>{i18n.t('mcp.variableAdd')}</Button></div>
				</div>
				<LevelGate min="advanced">
					<FormField label={i18n.t('mcp.directory')} hint={i18n.t('mcp.directoryHint')}>
						{#snippet children({ id, hintId })}<TextField {id} variant="mono" spellcheck={false} aria-describedby={hintId} bind:value={directory} oninput={touched} />{/snippet}
					</FormField>
				</LevelGate>
			{:else}
				<FormField label={i18n.t('mcp.url')} hint={invalidUrl ? i18n.t('mcp.urlInvalid') : undefined}>
					{#snippet children({ id, hintId })}
						<TextField {id} variant="mono" type="url" spellcheck={false} placeholder={i18n.t('mcp.urlPlaceholder')} aria-invalid={invalidUrl} aria-describedby={hintId} bind:value={url} oninput={touched} />
					{/snippet}
				</FormField>
				<FormField label={i18n.t('mcp.auth')} hint={i18n.t('mcp.authHint')}>
					{#snippet children({ id, hintId })}
						<div class="input-row">
							<TextField {id} variant="mono" type="password" autocomplete="off" aria-describedby={hintId} placeholder={authSaved ? i18n.t('mcp.kept') : 'Bearer ...'} bind:value={auth} oninput={touched} />
							{#if authSaved}<IconButton size="sm" icon="x" label={i18n.t('mcp.authRemove')} onclick={() => ((authSaved = false), touched())} />{/if}
						</div>
						{#if auth.trim() && !/\s/.test(auth.trim())}<div class="hint warn">{i18n.t('mcp.authBearer')}</div>{/if}
					{/snippet}
				</FormField>
				<LevelGate min="advanced">
					<div class="fld" role="group" aria-labelledby="{uid}-headers">
						<span class="lbl" id="{uid}-headers">{i18n.t('mcp.headers')}</span>
						{@render pairs(headers, { name: i18n.t('mcp.headerName'), value: i18n.t('mcp.headerValue'), remove: i18n.t('mcp.headerRemove') }, false, (index) => {
							headers.splice(index, 1);
							touched();
						})}
						<div><Button size="sm" variant="ghost" icon="plus" onclick={() => headers.push({ name: '', value: '', saved: false })}>{i18n.t('mcp.headerAdd')}</Button></div>
						<div class="hint">{i18n.t('mcp.throughManager')}</div>
					</div>
				</LevelGate>
			{/if}
		</div>
	</div>
	{#if server?.tools?.length}
		<LevelGate min="developer">
			<details class="rows">
				<summary>{i18n.t('mcp.rowParams')}</summary>
				<div class="hint">{i18n.t('mcp.rowParamsHint', { value: tools.settings.behavior.row_param || i18n.t('mcp.rowParamNone') })}</div>
				{#each server.tools as tool (tool.name)}
					<label class="row-param"><code>{tool.name}</code><TextField variant="mono" aria-label={i18n.t('mcp.rowParamFor', { name: tool.name })} bind:value={() => rowParams[tool.name] ?? '', (value) => (rowParams[tool.name] = String(value ?? ''))} /></label>
				{/each}
			</details>
		</LevelGate>
	{/if}
	<div class="inline-actions">
		<Button icon="play" disabled={!testable || testing !== null} onclick={() => void test()}>{testing ? i18n.t('mcp.testing') : i18n.t('mcp.test')}</Button>
		{#if !server}<LinkButton aria-expanded={jsonOpen} aria-controls="{uid}-json" onclick={() => (jsonOpen = !jsonOpen)}>{i18n.t('mcp.json')}</LinkButton>{/if}
	</div>
	{#if jsonOpen}
		<div class="fld">
			<TextArea mono id="{uid}-json" spellcheck={false} aria-label={i18n.t('mcp.jsonLabel')} aria-describedby="{uid}-json-hint" placeholder={'{ "mcpServers": { } }'} bind:value={json} oninput={paste} />
			<div class={['hint', json.trim() && !pasted && 'warn']} id="{uid}-json-hint" role="status">
				{#if json.trim() && !pasted}{i18n.t('mcp.jsonBad')}{:else if many}{i18n.t('mcp.jsonMany', { count: pasted?.length ?? 0 })}{:else if filled}{i18n.t('mcp.jsonFilled', { name: filled })}{:else}{i18n.t('mcp.jsonHint')}{/if}
			</div>
		</div>
	{/if}
	<div class="outcome" role="status">
		{#if problem}
			<div class="callout err"><Icon name="alert" /><div>{problem}</div></div>
		{:else if result?.ok}
			<div class="callout ok"><Icon name="check" /><div>{found}{#if !server}{' '}{i18n.t('mcp.testOkHint')}{/if}</div></div>
		{:else if result}
			<div class="callout err"><Icon name="alert" /><div class="grow">{i18n.t(whyKey(result.reason))}{#if result.detail}<code class="detail">{result.detail}</code>{/if}</div></div>
			{#if result.lines.length}
				<details class="rows"><summary>{i18n.t('mcp.testLog')}</summary>
					<!-- A long log scrolls inside, and the keyboard must reach it. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre class="log" tabindex="0">{result.lines.map((line) => line.text).join('\n')}</pre>
				</details>
			{/if}
		{/if}
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!ready || saving} onclick={() => void save()}>{server ? i18n.t('common.save') : i18n.t('mcp.add')}</Button>
	{/snippet}
</Dialog>

<style>
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.hint { font-size: 12px; color: var(--text-2); line-height: 1.55; }
	.hint.warn { color: var(--warning); }
	.kv-rows :global(.field) { height: var(--h-m); }
	.stack { display: grid; gap: 14px; margin-top: 12px; }
	.kv-rows:empty { display: none; }
	.outcome { display: grid; gap: 10px; }
	.outcome:empty { display: none; }
	.detail { display: block; margin-top: 4px; font: 12px/1.5 var(--font-mono); direction: ltr; text-align: start; unicode-bidi: isolate; overflow-wrap: anywhere; }
	.rows { font-size: 13px; }
	.rows summary { cursor: pointer; color: var(--accent); font-weight: 600; margin-bottom: 6px; }
	.row-param { display: grid; grid-template-columns: minmax(0, 1fr) 160px; gap: 10px; align-items: center; margin-top: 8px; }
	.row-param code { font: 12px var(--font-mono); direction: ltr; text-align: start; overflow-wrap: anywhere; }
	.log { margin: 0; padding: 10px 12px; border-radius: var(--r-s); background: var(--code-bg); font: 12px/1.6 var(--font-mono); direction: ltr; text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto; scrollbar-gutter: stable; }
</style>
