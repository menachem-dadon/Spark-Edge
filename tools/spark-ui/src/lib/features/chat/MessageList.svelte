<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { reducedMotion } from '$lib/design-system/motion';
	import { useI18n } from '$lib/state/ui-scope';
	import AssistantMessage from './AssistantMessage.svelte';
	import BranchNote from './BranchNote.svelte';
	import CompactNote from './CompactNote.svelte';
	import { compactPlaces } from './compaction';
	import { useChat } from './chat.svelte';
	import { bringIntoView, clearMarks, markMatches } from './find-marks';
	import type { ChatSettings } from './settings';
	import { siblingsOf } from './tree';
	import { turnsOf, type Turn } from './turns';
	import UserMessage from './UserMessage.svelte';
	import { MessageWindow } from './window.svelte';

	// The messages of the open conversation, from the first to the current version of the last one.
	// While an answer is written the list follows it, unless the reader scrolled up (3.26).
	// A long conversation shows only the messages near the visible part (virtualization), so it opens and scrolls fast.
	interface Props {
		settings: ChatSettings;
	}

	let { settings }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	let box = $state<HTMLElement | null>(null);
	// The reader is at the end of the list, so new text keeps it there.
	let atEnd = $state(true);

	const conversation = $derived(chat.current);
	// Only another conversation opens at the end: the same one read again from the manager keeps its place.
	const conversationId = $derived(conversation?.id);
	const path = $derived(chat.path);
	const running = $derived(conversation ? chat.running[conversation.id] : undefined);
	const busy = $derived(running !== undefined);
	const turns = $derived(turnsOf(path));
	// The summary that the model reads now, if any. The ones before it are part of it.
	const summarized = $derived(path.findLast((message) => message.compact)?.id);
	const places = $derived(compactPlaces(path));
	const lastAnswer = $derived(turns.findLast((turn) => turn.kind === 'answer'));
	const growth = $derived(path.reduce((size, message) => size + message.content.length + (message.reasoning?.length ?? 0), path.length * 1000));

	const keyOf = (turn: Turn) => (turn.kind === 'user' ? turn.message.id : turn.id);
	const keys = $derived(turns.map(keyOf));
	const view = new MessageWindow();
	const shown = $derived(turns.slice(view.start, view.end));
	// The space of the messages that are not drawn, so the scroll bar and the position stay true.
	const space = $derived.by(() => {
		void view.version;
		return view.spacers(keys, turns.map((turn) => turn.kind));
	});

	let frame = 0;
	function measure() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!box) return;
			const kinds = turns.map((turn) => turn.kind);
			// The reader at the end sees the last messages, whatever the guesses of the ones above say.
			if (atEnd) view.showEnd(keys.length, box.clientHeight, keys, kinds);
			else view.update(box, keys, kinds);
		});
	}

	// The place of the last scroll, to tell a reader who went up from text that grew below them.
	let lastTop = 0;
	const fromEnd = (element: HTMLElement) => element.scrollHeight - element.scrollTop - element.clientHeight;
	// The reader scrolls up by hand: the time of the last key that scrolls up, and a scroll bar or a finger that is held.
	// Any move up by hand leaves the end, even of one pixel (8.3.1). Text that grows or shrinks never does.
	let handAt = 0;
	let holding = false;
	const byHand = () => holding || performance.now() - handAt < 300;
	// Grows when the reader scrolls by hand, which ends the way to a message of the search.
	let trip = 0;

	function leave() {
		if (box && box.scrollHeight > box.clientHeight) atEnd = false;
	}

	function onScroll() {
		if (!box) return;
		const up = box.scrollTop < lastTop - 0.5;
		// A move up without a hand that is far from the end (a search in the page) also leaves it.
		if (up && (byHand() || fromEnd(box) >= 48)) atEnd = false;
		else if (!up && fromEnd(box) <= 2) atEnd = true;
		lastTop = box.scrollTop;
		measure();
	}

	function onWheel(event: WheelEvent) {
		trip++;
		const list = box;
		const target = event.target;
		if (!list || !(target instanceof Element) || event.defaultPrevented || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
		const mode = event.deltaMode;
		const delta = event.deltaY;
		if (Math.abs(delta) <= Math.abs(event.deltaX)) return;
		if (delta > 0) {
			const code = target.closest<HTMLPreElement>('.codeblock[data-folded="true"] > pre');
			if (!code || !event.cancelable || code.scrollHeight <= code.clientHeight || fromEnd(list) <= 1) return;
			// Reveal the rest of the code block in the conversation before scrolling inside it.
			const bottom = list.getBoundingClientRect().top + list.clientTop + list.clientHeight;
			if (code.getBoundingClientRect().bottom <= bottom + 1) return;
			let pixels = delta;
			if (mode === WheelEvent.DOM_DELTA_LINE) pixels *= parseFloat(getComputedStyle(code).lineHeight);
			if (mode === WheelEvent.DOM_DELTA_PAGE) pixels *= list.clientHeight;
			event.preventDefault();
			list.scrollBy({ top: pixels, behavior: 'instant' });
			return;
		}
		// A wheel up leaves the end before the browser moves the list, unless a box inside a message takes it.
		for (let node: Element | null = target; node && node !== list; node = node.parentElement) {
			if (node.scrollHeight <= node.clientHeight) continue;
			const style = getComputedStyle(node);
			if (/auto|scroll/.test(style.overflowY) && (node.scrollTop > 0 || style.overscrollBehaviorY !== 'auto')) return;
		}
		leave();
	}

	// Keys that scroll the list up, when no field or menu takes them.
	const upKeys = new Set(['ArrowUp', 'PageUp', 'Home']);
	function onKey(event: KeyboardEvent) {
		const up = upKeys.has(event.code) || (event.code === 'Space' && event.shiftKey);
		if (!up || event.ctrlKey || event.altKey || event.metaKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"]')) return;
		handAt = performance.now();
		trip++;
	}

	// A press on the scroll bar itself (the list is the target, not a message in it), or a finger on the list.
	function onPointerDown(event: PointerEvent) {
		if (event.target !== box && event.pointerType !== 'touch') return;
		holding = true;
		trip++;
	}

	$effect(() => {
		const release = () => (holding = false);
		addEventListener('pointerup', release);
		addEventListener('pointercancel', release);
		addEventListener('keydown', onKey, true);
		return () => {
			removeEventListener('pointerup', release);
			removeEventListener('pointercancel', release);
			removeEventListener('keydown', onKey, true);
		};
	});

	// The reader at the end stays there while the text grows and while the messages take their real height.
	const following = () => atEnd && !(busy && !settings.autoScroll);
	function stick() {
		if (!box) return;
		// A scroll up by hand whose event did not arrive yet already means the reader left the end. At the end the browser does
		// not move the text by itself (overflow-anchor: none), so only the reader moves it up.
		if (box.scrollTop < lastTop - 0.5 && (byHand() || fromEnd(box) >= 48)) atEnd = false;
		if (!following()) return;
		box.scrollTop = box.scrollHeight;
		lastTop = box.scrollTop;
	}

	function toEnd(smooth = false) {
		view.showEnd(keys.length, box?.clientHeight ?? 800, keys, turns.map((turn) => turn.kind));
		atEnd = true;
		void tick().then(() => {
			if (!box) return;
			box.scrollTo({ top: box.scrollHeight, behavior: smooth && !reducedMotion() ? 'smooth' : 'instant' });
			lastTop = box.scrollTop;
		});
	}

	// The drawn messages report their height, so the space of the hidden ones is right after the first look.
	$effect(() => {
		const element = box;
		if (!element) return;
		const inner = element.querySelector<HTMLElement>('.msgs-inner') ?? element;
		// It runs after the layout and before the paint, so the end never shows a jump.
		const observer = new ResizeObserver((entries) => {
			if (view.measured(entries)) measure();
			stick();
		});
		const watch = () => element.querySelectorAll<HTMLElement>('.msgs-inner > [data-message]').forEach((item) => observer.observe(item));
		const mutations = new MutationObserver(watch);
		mutations.observe(inner, { childList: true });
		observer.observe(inner);
		watch();
		// A list of another size shows other messages.
		const size = new ResizeObserver(() => measure());
		size.observe(element);
		return () => {
			observer.disconnect();
			mutations.disconnect();
			size.disconnect();
		};
	});

	// A conversation opens at its end.
	$effect(() => {
		void conversationId;
		untrack(() => {
			view.reset();
			toEnd();
		});
	});

	// Messages were added or removed: the window keeps its place, or follows the end.
	$effect(() => {
		const count = keys.length;
		untrack(() => {
			if (atEnd) view.showEnd(count, box?.clientHeight ?? 800, keys, turns.map((turn) => turn.kind));
			else view.clamp(count);
			measure();
		});
	});

	// New text follows the reader who is at the end, when the setting allows: once a frame, not once a word.
	let follow = 0;
	$effect(() => {
		void growth;
		if (!following() || follow) return;
		follow = requestAnimationFrame(() => {
			follow = 0;
			stick();
		});
	});

	// A new message from this window always scrolls to it.
	$effect(() => {
		void path.length;
		if (busy) untrack(() => toEnd());
	});

	// The words of the search are marked in the messages, also after a message is drawn again.
	const find = chat.find;
	const finding = $derived(find.query !== '' && find.conversation === conversationId);
	const mark = () => (box && finding ? markMatches(box, find.query, find.message) : null);
	$effect(() => {
		if (!finding || !box) return;
		void find.message;
		let waiting = 0;
		const observer = new MutationObserver(() => {
			waiting ||= requestAnimationFrame(() => {
				waiting = 0;
				mark();
			});
		});
		observer.observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
		mark();
		return () => {
			observer.disconnect();
			cancelAnimationFrame(waiting);
			clearMarks();
		};
	});

	// The list goes to the message of the search. The texts and the heights around it may still change, so the place is checked
	// in each frame until it stays.
	async function goTo(message: string) {
		const mine = ++trip;
		// The words may be in another version of an answer.
		if (!chat.reveal(message)) return;
		atEnd = false;
		await tick();
		let still = 0;
		for (let frames = 0; still < 4 && frames < 120 && mine === trip && box && finding; frames++) {
			const at = turns.findIndex((turn) => (turn.kind === 'user' ? turn.message.id === message : turn.parts.some((part) => part.message.id === message || part.results.some((result) => result.id === message))));
			if (at < 0) return;
			const key = CSS.escape(keys[at] ?? '');
			let element = box.querySelector(`[data-message="${key}"]`);
			if (!element) {
				view.showAt(at, box.clientHeight, keys, turns.map((turn) => turn.kind));
				await tick();
				element = box?.querySelector(`[data-message="${key}"]`) ?? null;
			}
			if (!element || !box) return;
			const place = mark() ?? element.querySelector(`[data-part="${CSS.escape(message)}"]:not([hidden] *)`) ?? element;
			const moved = bringIntoView(place, box);
			lastTop = box.scrollTop;
			still = moved || element.querySelector('.md:not([data-ready])') ? 0 : still + 1;
			await new Promise((next) => requestAnimationFrame(next));
		}
		// The whole conversation is in view, or the message is the last one.
		if (mine === trip && box && fromEnd(box) <= 2) atEnd = true;
	}
	$effect(() => {
		void find.moves;
		if (finding) untrack(() => void goTo(find.message));
	});
</script>

{#snippet notes(id: string)}
	{#each places.get(id) ?? [] as place (place.message)}<CompactNote compact={place.compact} message={place.message} active={place.message === summarized} {busy} kept={place.kept} />{/each}
{/snippet}

<div class="msgs-wrap">
	<div class={['msgs', atEnd && 'pinned']} bind:this={box} onscroll={onScroll} onwheel={onWheel} onpointerdown={onPointerDown} role="log" aria-label={i18n.t('chat.messages')} aria-live="off">
		<div class="msgs-inner">
			{#if conversation?.forked_from}<BranchNote source={conversation.forked_from} />{/if}
			{#if settings.showSystem && settings.systemPrompt.trim()}
				<div class="system"><span class="sys-title"><Icon name="settings" />{i18n.t('chat.systemShown')}</span><p>{settings.systemPrompt}</p></div>
			{/if}
			{#if conversation}
				{#if space.before > 0}<div class="spacer" style:height="{space.before}px" aria-hidden="true"></div>{/if}
				{#each shown as turn (keyOf(turn))}
					{#if turn.kind === 'user'}
						<UserMessage message={turn.message} versions={siblingsOf(conversation.messages, turn.message.id)} {settings} {busy} />
						{@render notes(turn.message.id)}
					{:else}
						<AssistantMessage answer={turn} versions={siblingsOf(conversation.messages, turn.id)} {settings} {running} last={turn === lastAnswer} {busy} followCode={settings.autoScroll && atEnd} {notes} noted={(id) => places.has(id)} />
						{@render notes(turn.last.id)}
					{/if}
				{/each}
				{#if space.after > 0}<div class="spacer" style:height="{space.after}px" aria-hidden="true"></div>{/if}
			{/if}
		</div>
	</div>
	{#if !atEnd}
		<IconButton icon="down" class="to-end" label={i18n.t('chat.toBottom')} onclick={() => toEnd(true)} />
	{/if}
</div>

<style>
	/* The area that scrolls goes on under the open list (ChatScreen), so only the messages in it move when the list opens. */
	.msgs-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); }
	.msgs { flex: 1; overflow: auto; padding: 28px 24px 12px; --list-now: inherit; padding-inline-start: calc(24px + var(--list-now)); }
	.msgs-inner { max-width: var(--read-w); margin: 0 auto; display: flex; flex-direction: column; gap: 24px; font-size: calc(var(--fs-body) * var(--chat-scale, 1)); }
	/* At the end the list follows the end itself; in the middle the browser keeps the text in place (scroll anchoring). */
	.msgs.pinned { overflow-anchor: none; }
	/* The browser keeps a message in place, never a spacer whose height is only a guess. */
	.spacer { flex: none; overflow-anchor: none; }
	.system { border: 1px dashed var(--control-border); border-radius: 12px; padding: 10px 14px; font-size: .9em; color: var(--text-2); background: var(--layer); }
	.system .sys-title { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; }
	.system .sys-title :global(svg.i) { width: 14px; height: 14px; }
	.system p { margin: 4px 0 0; white-space: pre-wrap; line-height: 1.7; }
	.msgs-wrap :global(.to-end) { position: absolute; bottom: 12px; --list-now: inherit; inset-inline-start: calc(50% + var(--list-now) / 2); translate: -50% 0; background: var(--surface); border: 1px solid var(--border); border-radius: 50%; box-shadow: var(--shadow-sm); }
	.msgs-wrap :global(.to-end:dir(rtl)) { translate: 50% 0; }
	.msgs-wrap :global(.to-end:hover) { background: var(--surface-2); }
</style>
