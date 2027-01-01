<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import Button from '$lib/design-system/components/Button.svelte';
	import CodeBlock from '$lib/design-system/components/CodeBlock.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText, fileStem, saveFile } from '$lib/files';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { ARTIFACT_ICONS, drawingPage, type Artifact } from './artifacts';
	import { useChat } from './chat.svelte';
	import { focusComposer } from './focus';
	import { diagramOf } from './mermaid';
	import { createPreview, removePreview } from './preview';
	import SidePanel from './SidePanel.svelte';

	// One page, drawing or diagram of the conversation, beside it: how it looks or its code, its versions, and a file of it. A page
	// and a drawing run in a closed frame with no network (preview.ts); a diagram is drawn by the app.
	interface Props {
		artifact: Artifact;
		version: number;
		// In a narrow window the panel lies over the conversation.
		covering: boolean;
	}

	let { artifact, version, covering }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const copied = useCopied();
	const EXTENSIONS = { html: 'html', svg: 'svg', mermaid: 'mmd' } as const;
	let panel = $state<HTMLElement | null>(null);
	let tab = $state<'view' | 'code'>('view');
	// The code of the page that tried to load from the internet, and of the one that may do it.
	let blocked = $state('');
	let allowed = $state('');
	let diagram = $state<Awaited<ReturnType<typeof diagramOf>> | null>(null);

	const key = $derived(artifact.key);
	const type = $derived(artifact.type);
	const count = $derived(artifact.versions.length);
	const code = $derived(artifact.versions[version]?.code ?? '');
	const name = $derived(artifact.title || i18n.t(`art.${artifact.type}Name`));
	const online = $derived(type === 'html' && allowed === code);
	const page = $derived(type === 'svg' ? drawingPage(code) : code);
	const look = $derived(scope.theme === 'dark' ? 'dark' : 'default');

	// Another artifact starts with how it looks, and the keyboard goes to it.
	$effect(() => {
		void key;
		untrack(() => {
			tab = 'view';
			void tick().then(() => panel?.querySelector<HTMLElement>('.seg button')?.focus({ preventScroll: true }));
		});
	});

	// A new version that arrives while the last one shows takes its place.
	let seen = { key: '', count: 0 };
	$effect(() => {
		const now = { key, count };
		untrack(() => {
			if (now.key === seen.key && now.count > seen.count && version === seen.count - 1) step(now.count - 1);
			seen = now;
		});
	});

	$effect(() => {
		if (type !== 'mermaid') return;
		const source = code;
		let live = true;
		diagram = null;
		void diagramOf(source, look, getComputedStyle(document.body).fontFamily).then((result) => {
			if (live) diagram = result;
		});
		return () => (live = false);
	});

	function frame(html: string, network: boolean, title: string): Attachment<HTMLElement> {
		return (node) => {
			const element = createPreview(html, { online: network, title, onBlocked: () => (blocked = code), onEscape: () => void close() });
			node.append(element);
			return () => removePreview(element);
		};
	}

	function step(next: number) {
		chat.artifacts.show({ key: artifact.key, version: next });
	}

	// The focus goes to the message box, as after every part of the chat that closes.
	async function close() {
		chat.artifacts.close();
		await tick();
		focusComposer();
	}

	async function copy() {
		const done = await copyText(code);
		if (done) toast.say(i18n.t('art.copied', { name }));
		else toast.show(i18n.t('chat.copyFailed'), { tone: 'error' });
		return done;
	}

	function save() {
		const file = `${fileStem(name)}.${EXTENSIONS[type]}`;
		saveFile(code, file);
		toast.show(i18n.t(type === 'html' ? 'art.savedPage' : 'art.saved', { name: file }));
	}

	function enlarge() {
		if (type !== 'mermaid') chat.viewer = { kind: 'html', code: type === 'svg' ? drawingPage(code, true) : code, online, title: name };
		else if (diagram && 'svg' in diagram) chat.viewer = { kind: 'diagram', svg: diagram.svg, title: name };
	}
</script>

<SidePanel bind:ref={panel} icon={ARTIFACT_ICONS[type]} title={name} kind={i18n.t(`art.${type}`)} closeLabel={i18n.t('art.close')} {covering} artifact={artifact.key} onClose={() => void close()}>
	<div class="art-tools">
		<Segmented size="sm" label={i18n.t('art.viewOrCode')} options={[{ value: 'view', label: i18n.t('art.view') }, { value: 'code', label: i18n.t('art.code') }]} bind:value={tab} />
		{#if count > 1}
			<span class="art-ver" role="group" aria-label={i18n.t('art.version')}>
				<IconButton icon="prev" flip label={i18n.t('art.previous')} disabled={version === 0} onclick={() => step(version - 1)} />
				<bdi aria-hidden="true">{version + 1}/{count}</bdi>
				<span class="sr-only" role="status">{i18n.t('art.versionOf', { number: version + 1, count })}</span>
				<IconButton icon="next" flip label={i18n.t('art.next')} disabled={version === count - 1} onclick={() => step(version + 1)} />
			</span>
		{/if}
		<span class="grow"></span>
		<IconButton size="sm" icon={copied.icon()} label={i18n.t('art.copy')} onclick={() => void copy().then((done) => done && copied.mark())} />
		<IconButton size="sm" icon="download" label={i18n.t('art.save')} onclick={save} />
		<IconButton size="sm" icon="expand" label={i18n.t('art.enlarge')} disabled={type === 'mermaid' && !(diagram && 'svg' in diagram)} onclick={enlarge} />
	</div>
	{#if blocked === code && !online}
		<div class="net"><Icon name="globe" /><span class="grow">{i18n.t('chat.previewBlocked')}</span><Button size="sm" onclick={() => (allowed = code)}>{i18n.t('chat.previewAllowNet')}</Button></div>
	{/if}
	<div class="art-stage">
		{#if tab === 'code'}
			<CodeBlock text={code} title={type} copyLabel={i18n.t('chat.copy')} onCopy={copy} />
		{:else if type === 'mermaid'}
			{#if diagram && 'svg' in diagram}
				<!-- Drawn and cleaned by mermaid.ts. -->
				<div class="art-svg" role="img" aria-label={name}>{@html diagram.svg}</div>
			{:else if diagram}
				<p class="callout err"><Icon name="alert" />{i18n.t(diagram.stage === 'load' ? 'chat.diagramLoadFailed' : diagram.stage === 'syntax' ? 'chat.diagramSyntax' : diagram.stage === 'render' ? 'chat.diagramRenderFailed' : 'chat.diagramFilterFailed')}{#if diagram.line}{' '}{i18n.t('chat.diagramLine', { line: diagram.line })}{/if}</p>
			{:else}
				<p class="muted" role="status">{i18n.t('chat.diagramWait')}</p>
			{/if}
		{:else}
			<div class="art-frame" {@attach frame(page, online, name)}></div>
		{/if}
	</div>
	<div class="art-foot"><Icon name="lock" />{i18n.t(type === 'mermaid' ? 'art.safeDiagram' : online ? 'art.safeOnline' : 'art.safe')}</div>
</SidePanel>

<style>
	.art-tools { flex: none; display: flex; align-items: center; gap: 6px; padding-block: 8px; padding-inline: 10px 12px; border-bottom: 1px solid var(--border); background: var(--surface); }
	.grow { flex: 1; }
	.art-ver { display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--text-2); }
	.art-ver :global(.icon-btn) { width: 24px; height: 24px; }
	.art-ver :global(.icon-btn svg.i) { width: 14px; height: 14px; }
	.net { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--border); font-size: 13px; }
	.net .grow { min-width: 160px; }
	.art-stage { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; padding-block: 14px; padding-inline: 14px calc(14px - var(--bar, 0px)); }
	.art-stage :global(.codeblock pre) { white-space: pre; }
	.art-frame { height: 100%; min-height: 460px; border: 1px solid var(--border); border-radius: var(--r-s); background: #FFFFFF; overflow: hidden; }
	.art-frame :global(iframe) { display: block; width: 100%; height: 100%; border: 0; }
	.art-svg { display: grid; place-items: center; min-height: 100%; padding: 20px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); }
	.art-svg :global(svg) { max-width: 100%; height: auto; }
	.muted { font-size: 13px; color: var(--text-2); }
	.art-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-top: 1px solid var(--border); font-size: 12px; color: var(--text-2); line-height: 1.5; }
	.art-foot :global(svg.i) { width: 14px; height: 14px; flex: none; }
</style>
