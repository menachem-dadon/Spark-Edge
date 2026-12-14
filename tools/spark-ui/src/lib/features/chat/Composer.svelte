<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import { pasteAsFile, prepareFile, type Capability, type FileProblem } from './files';
	import GenStatus from './GenStatus.svelte';
	import LiveMarkdown from './LiveMarkdown.svelte';
	import type { ChatSettings, ReasoningChoice } from './settings';
	import type { Attachment } from './types';

	// The message box (3.12 to 3.18): text, attached files, the thinking depth, and send or stop.
	interface Props {
		settings: ChatSettings;
		can: Capability;
		contextSize: number;
	}

	let { settings, can, contextSize }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	let text = $state('');
	let files = $state<Attachment[]>([]);
	let preparing = $state(0);
	let field = $state<HTMLTextAreaElement | null>(null);
	let picker = $state<HTMLInputElement | null>(null);
	let pasted = 0;

	const conversationId = $derived(chat.current?.id);
	const running = $derived(conversationId ? chat.running[conversationId] : undefined);
	const last = $derived(chat.path.at(-1));
	const reasoningText: Record<ReasoningChoice, MessageKey> = { model: 'chat.reasonModel', off: 'chat.reasonOff', low: 'chat.reasonLow', medium: 'chat.reasonMedium', high: 'chat.reasonHigh', max: 'chat.reasonMax' };
	const reasoningHint: Record<ReasoningChoice, MessageKey> = { model: 'chat.reasonModelHint', off: 'chat.reasonOffHint', low: 'chat.reasonLowHint', medium: 'chat.reasonMediumHint', high: 'chat.reasonHighHint', max: 'chat.reasonMaxHint' };
	const choices: ReasoningChoice[] = ['model', 'off', 'low', 'medium', 'high', 'max'];
	const problemText: Record<FileProblem, MessageKey> = { empty: 'chat.fileEmpty', unreadable: 'chat.fileUnreadable', vision: 'chat.fileVision', audio: 'chat.fileAudio', tooLarge: 'chat.fileTooLarge' };
	const canSend = $derived((text.trim().length > 0 || files.length > 0) && preparing === 0);

	function grow() {
		if (!field) return;
		field.style.height = 'auto';
		field.style.height = `${Math.min(200, field.scrollHeight)}px`;
	}

	// Files from the picker, a paste or a drop. Each one is checked, read and stored before it shows.
	export async function addFiles(list: Iterable<File>) {
		for (const file of list) {
			preparing += 1;
			try {
				const result = await prepareFile(file, settings, can, (blob, name) => api.uploadAttachment(blob, name));
				if ('attachment' in result) files = [...files, result.attachment];
				else toast.show(i18n.t(problemText[result.problem], { name: result.name }), { tone: 'error' });
			} catch (reason) {
				toast.show(i18n.t('chat.fileFailed', { name: file.name, error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
			} finally {
				preparing -= 1;
			}
		}
		field?.focus();
	}

	async function send() {
		if (running) {
			chat.stop();
			return;
		}
		if (!canSend) {
			field?.focus();
			return;
		}
		const wasNew = !chat.current;
		const message = text;
		const extra = files;
		text = '';
		files = [];
		queueMicrotask(grow);
		const id = await chat.send(message, extra);
		if (!id) {
			// Nothing was sent (no model, or the model is missing): the text comes back to the box.
			text = message;
			files = extra;
			queueMicrotask(grow);
			return;
		}
		if (wasNew) void goto(`#/chat/${id}`, { replaceState: false });
	}

	function key(event: KeyboardEvent) {
		// Esc in the message box stops the answer that is being written.
		if (event.key === 'Escape' && running) {
			event.preventDefault();
			chat.stop();
			return;
		}
		if (event.key !== 'Enter' || event.isComposing) return;
		const ctrl = event.ctrlKey || event.metaKey;
		const sends = settings.sendKey === 'enter' ? !event.shiftKey && !ctrl : ctrl;
		if (!sends) return;
		event.preventDefault();
		void send();
	}

	function paste(event: ClipboardEvent) {
		const data = event.clipboardData;
		if (!data) return;
		const pastedFiles = [...data.files];
		if (pastedFiles.length > 0) {
			event.preventDefault();
			void addFiles(pastedFiles);
			return;
		}
		const value = data.getData('text/plain');
		const file = pasteAsFile(value, settings.pasteToFile, i18n.t('chat.pastedName', { count: ++pasted }));
		if (!file) return;
		event.preventDefault();
		toast.show(i18n.t('chat.pastedToast'));
		void addFiles([file]);
	}

	function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const list = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = '';
		void addFiles(list);
	}

	const soon = (key: MessageKey, wave: string) => toast.show(i18n.t('cmd.soonToast', { name: i18n.t(key), wave }));

	// Ctrl+L and the suggestions of a new chat put text here.
	export function fill(value: string) {
		text = value;
		queueMicrotask(() => {
			grow();
			field?.focus();
			field?.setSelectionRange(value.length, value.length);
		});
	}
</script>

<div class="composer-wrap">
	<div class="composer-inner">
		<GenStatus {running} model={chat.model} {contextSize} last={last?.role === 'assistant' ? last : undefined} />
		<div class="composer">
			{#if files.length || preparing}
				<div class="files" role="list" aria-label={i18n.t('chat.attachments')}>
					{#each files as file, index (index)}
						<span role="listitem"><AttachmentChip {file} onOpen={() => (chat.viewer = { kind: 'file', attachment: file })} onRemove={() => (files = files.filter((_, at) => at !== index))} /></span>
					{/each}
					{#if preparing}<span class="preparing" role="listitem"><span class="gen-dot" aria-hidden="true"></span>{i18n.t('chat.preparing')}</span>{/if}
				</div>
			{/if}
			<div class="box">
				<textarea bind:this={field} class={[settings.liveMarkdown && 'formatted']} bind:value={text} rows="1" placeholder={i18n.t('chat.placeholder')} aria-label={i18n.t('chat.composer')} data-composer oninput={grow} onkeydown={key} onpaste={paste}></textarea>
				{#if settings.liveMarkdown}<LiveMarkdown {field} {text} />{/if}
			</div>
			<div class="composer-row">
				<Menu label={i18n.t('chat.attach')}>
					{#snippet trigger({ props })}<IconButton {...props} icon="clip" label={i18n.t('chat.attach')} />{/snippet}
					<MenuItem icon="clip" onSelect={() => picker?.click()}>{i18n.t('chat.attachFile')}</MenuItem>
					<MenuItem icon="folder" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.attachMention', 'UI-5')}>{i18n.t('chat.attachMention')}</MenuItem>
					<LevelGate min="advanced"><MenuItem icon="plug" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.attachMcp', 'UI-5')}>{i18n.t('chat.attachMcp')}</MenuItem></LevelGate>
				</Menu>
				<input bind:this={picker} type="file" multiple hidden onchange={picked} />
				<IconButton icon="book" label={i18n.t('chat.prompts')} title={i18n.t('chat.prompts')} onclick={() => soon('chat.prompts', 'UI-11')} />
				<Menu label={i18n.t('chat.reasoningMenu')}>
					{#snippet trigger({ props })}<button {...props} class="chip"><Icon name="brain" />{i18n.t('chat.reasoning', { value: i18n.t(reasoningText[settings.reasoning]) })}</button>{/snippet}
					{#each choices as choice (choice)}
						<MenuItem icon={choice === settings.reasoning ? 'check' : 'brain'} hint={i18n.t(reasoningHint[choice])} onSelect={() => void chat.setConversationSettings({ reasoning: choice })}>{i18n.t(reasoningText[choice])}</MenuItem>
					{/each}
				</Menu>
				<LevelGate min="advanced"><button class="chip" onclick={() => soon('chat.tools', 'UI-5')}><Icon name="tool" />{i18n.t('chat.tools')}<span class="soon">{i18n.t('chat.soon')}</span></button></LevelGate>
				<span class="spacer"></span>
				<IconButton icon="mic" label={i18n.t('chat.mic')} title={i18n.t('chat.mic')} onclick={() => soon('chat.mic', 'UI-11')} />
				<button class={['send-btn', running && 'stop']} aria-label={running ? i18n.t('chat.stop') : i18n.t('chat.send')} onclick={() => void send()}><Icon name={running ? 'stop' : 'up'} /></button>
			</div>
		</div>
		<div class="composer-hint"><Icon name="lock" />{i18n.t('chat.hint')}</div>
	</div>
</div>

<style>
	.composer-wrap { flex: none; padding: 6px 24px 14px; }
	.composer-inner { max-width: var(--read-w); margin: 0 auto; }
	.composer { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-composer); box-shadow: 0 2px 12px rgba(32, 41, 67, .06); padding: 10px 10px 8px; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.composer:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.composer textarea { display: block; width: 100%; min-height: 30px; max-height: 200px; resize: none; border: 0; outline: 0; background: transparent; padding: 4px 10px; font-size: 15px; line-height: 1.6; }
	.box { position: relative; }
	/* The formatted lines show in its place; the cursor and the selection stay. */
	.composer textarea.formatted { color: transparent; caret-color: var(--text); }
	.composer textarea::placeholder { color: var(--text-2); }
	.files { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 4px 8px; }
	.preparing { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-2); padding-inline: 6px; }
	.composer-row { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
	.chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding-inline: 10px; border-radius: 999px; font-size: 12.5px; color: var(--text-2); border: 1px solid var(--border); transition: background var(--m-fast), color var(--m-fast); }
	.chip:hover { background: var(--fill); color: var(--text); }
	.chip :global(svg.i) { width: 15px; height: 15px; }
	.soon { font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 0 6px; }
	.spacer { flex: 1; }
	.send-btn { width: 40px; height: 40px; border-radius: 50%; background: var(--action); color: var(--on-action); display: grid; place-items: center; transition: background var(--m-fast) var(--ease), transform var(--m-fast) var(--ease); }
	.send-btn:hover { background: var(--action-hover); }
	.send-btn:active { transform: scale(.94); }
	.send-btn :global(svg.i) { width: 18px; height: 18px; stroke-width: 2.2; }
	.composer-hint { text-align: center; font-size: 11.5px; color: var(--text-2); margin-top: 8px; display: flex; align-items: center; justify-content: center; gap: 6px; }
	.composer-hint :global(svg.i) { width: 13px; height: 13px; }
</style>
