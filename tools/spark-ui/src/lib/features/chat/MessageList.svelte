<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { bring, COLUMN_CHANGE } from '$lib/design-system/column';
	import { Mover, pop, rise, springs } from '$lib/design-system/motion';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import AssistantMessage from './AssistantMessage.svelte';
	import BranchNote from './BranchNote.svelte';
	import CompactNote from './CompactNote.svelte';
	import { compactPlaces } from './compaction';
	import { useChat } from './chat.svelte';
	import { bringIntoView, clearMarks, markMatches } from './find-marks';
	import { composerField } from './focus';
	import type { ChatSettings } from './settings';
	import { siblingsOf } from './tree';
	import { turnsOf, type Turn } from './turns';
	import UserMessage from './UserMessage.svelte';
	import { DRAW_ALL, MessageWindow, type Place } from './window.svelte';

	// The messages of the open conversation, from the first to the current version of the last one.
	// While an answer is written the list follows it, unless the reader scrolled up (3.26).
	// A long conversation shows only the messages near the visible part (virtualization), so it opens and scrolls fast.
	interface Props {
		settings: ChatSettings;
	}

	let { settings }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	let box = $state<HTMLElement | null>(null);
	let inner = $state<HTMLElement | null>(null);
	// The reader is at the end of the list, so new text keeps it there.
	let atEnd = $state(true);
	// Text went up under the upper edge.
	let scrolled = $state(false);
	// The reader left the end, and new text waits under the view.
	let unread = $state(false);
	$effect(() => {
		if (atEnd) unread = false;
	});
	let end = $state<HTMLElement | null>(null);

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

	const keyOf = (turn: Turn) => (turn.kind === 'user' ? turn.message.id : turn.id);
	const keys = $derived(turns.map(keyOf));
	const kinds = $derived(turns.map((turn) => turn.kind));
	const view = new MessageWindow();
	const shown = $derived(turns.slice(view.start, view.end));
	// The space of the messages that are not drawn, so the scroll bar and the position stay true.
	const space = $derived.by(() => {
		void view.version;
		return view.spacers(keys, kinds);
	});
	const visible = () => box?.clientHeight || innerHeight;

	let frame = 0;
	function measure() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!box) return;
			view.settle();
			// The reader at the end sees the last messages, whatever the guesses of the ones above say.
			if (atEnd) view.showEnd(keys.length, box.clientHeight, keys, kinds);
			else view.update(box, keys, kinds);
			view.keep(atEnd ? null : placeNow(box));
			if (roomy) asked = questionHeight();
			fill();
		});
	}

	// The message at the top edge of the view: the next visit starts from it.
	function placeNow(list: HTMLElement): Place | null {
		const edge = list.getBoundingClientRect().top;
		for (const item of list.querySelectorAll<HTMLElement>('.msgs-inner > [data-message]')) {
			const { top, bottom } = item.getBoundingClientRect();
			if (bottom > edge) return { key: item.dataset.message ?? '', offset: top - edge };
		}
		return null;
	}

	// The rest is drawn by small steps while the window is idle. A step that would hold a frame of a motion back waits, but not for
	// long: other work may go on in every frame.
	const STEP_MS = 12;
	const STEP_WAIT = 120;
	let filling = 0;
	let fillBy = 0;
	function fill() {
		if (filling || view.complete(keys.length)) return;
		fillBy ||= performance.now() + STEP_WAIT;
		filling = requestIdleCallback(
			(deadline) => {
				filling = 0;
				if (deadline.timeRemaining() < STEP_MS && performance.now() < fillBy) return fill();
				fillBy = 0;
				view.widen(keys.length);
				if (keys.length > DRAW_ALL) measure();
				else void tick().then(fill);
			},
			{ timeout: STEP_WAIT }
		);
	}
	onDestroy(() => {
		cancelIdleCallback(filling);
		cancelAnimationFrame(frame);
		way.stop();
	});

	// The place of the last scroll, to tell a reader who went up from text that grew below them.
	let lastTop = 0;
	const fromEnd = (element: HTMLElement) => element.scrollHeight - element.scrollTop - element.clientHeight;
	// The end in the last picture that the reader saw. On a slow computer more text comes before the browser reports a scroll down
	// to it, and the reader is at the end all the same.
	let shownEnd = Infinity;
	const reachedEnd = (element: HTMLElement) => fromEnd(element) <= 2 || (busy && element.scrollTop >= shownEnd - 2);
	// The reader scrolls up by hand: the time of the last wheel or key that scrolls up, and a scroll bar or a finger that is held.
	// Any move up by hand leaves the end, even of one pixel (8.3.1). Text that grows or shrinks never does.
	let handAt = 0;
	let holding = false;
	const byHand = () => holding || performance.now() - handAt < 300;
	// Grows when the reader scrolls by hand, which ends the way to a message of the search.
	let trip = 0;

	// The way down to the end. It moves the list and not its content, whose movement would change the height of the list. Text that
	// grows never moves the page by more than this in one frame, unless half a screen of it is waiting.
	const STEP_PX = 7;
	const way = new Mover(0, moveTo, () => springs.smooth, 0.3);
	way.limit = (left) => Math.max(STEP_PX, (left - visible() / 2) / 8);
	// Under two frames of 144 Hz, so a screen of 120 or 144 Hz takes every second one.
	const GAP_MS = 12;
	way.gap = () => GAP_MS;
	function moveTo(top: number) {
		if (!box) return;
		box.scrollTop = top;
		lastTop = box.scrollTop;
	}

	// The answer that fills the rest of the screen under its question, from the question to the next one. So a short answer does
	// not move the page at all, and a long one moves it only from its second screen.
	let roomy = $state('');
	// The height of the question, which the answer leaves free.
	let asked = $state(0);
	const lastQuestion = $derived(turns.findLast((turn) => turn.kind === 'user'));
	const messageOf = (key: string | undefined) => (key && box?.querySelector<HTMLElement>(`[data-message="${CSS.escape(key)}"]`)) || null;
	const questionHeight = () => messageOf(lastQuestion && keyOf(lastQuestion))?.offsetHeight ?? asked;

	function leave() {
		way.stop();
		if (box && box.scrollHeight > box.clientHeight) atEnd = false;
	}

	function onScroll() {
		if (!box) return;
		scrolled = box.scrollTop > 2;
		const by = box.scrollTop - lastTop;
		// A move up without a hand that is far from the end (a search in the page) also leaves it.
		if (by < -0.5 && (byHand() || fromEnd(box) >= 48)) leave();
		else if (by > 0.5 && reachedEnd(box)) atEnd = true;
		lastTop = box.scrollTop;
		look();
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
		handAt = performance.now();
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
		way.stop();
	}

	// A press on the scroll bar itself (the list is the target, not a message in it), or a finger on the list.
	function onPointerDown(event: PointerEvent) {
		if (event.target !== box && event.pointerType !== 'touch') return;
		holding = true;
		trip++;
		way.stop();
	}

	$effect(() => {
		if (scope.away) return;
		const release = () => {
			// The browser takes the finger over, and goes on scrolling with it.
			if (holding) handAt = performance.now();
			holding = false;
		};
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
	const following = () => atEnd && (!busy || settings.autoScroll);
	// The end of an answer still draws its last words, its numbers and its buttons for a moment.
	const END_MS = 1000;
	let openedAt = 0;
	let endedAt = -Infinity;
	// The way ends behind another screen, and the reader who comes back is at the end at once.
	$effect.pre(() => {
		void scope.away;
		untrack(() => {
			way.stop();
			openedAt = performance.now();
		});
	});
	// Text that is written moves the page smoothly. The real heights of a conversation that opens do not: they are there before
	// its picture.
	const smooth = () => way.moving || (busy ? performance.now() - openedAt > 400 : performance.now() - endedAt < END_MS);

	function follow(glide: boolean) {
		if (!box) return;
		// A scroll up by hand whose event did not arrive yet already means the reader left the end. At the end the browser does
		// not move the text by itself (overflow-anchor: none), so only the reader moves it up.
		if (box.scrollTop < lastTop - 0.5 && (byHand() || fromEnd(box) >= 48)) leave();
		if (holding || !atEnd) return;
		if (!following()) {
			// The setting leaves the page still, and the answer goes on below it.
			if (fromEnd(box) > 2) atEnd = false;
			return;
		}
		const end = box.scrollHeight - box.clientHeight;
		if (!glide) {
			way.stop();
			box.scrollTop = box.scrollHeight;
			lastTop = box.scrollTop;
			return;
		}
		// Text that became shorter already moved the page.
		way.value = way.moving ? Math.min(way.value, end) : box.scrollTop;
		if (!way.moving) way.velocity = 0;
		if (way.moving || Math.abs(end - way.value) > 0.5) way.settle(end);
	}

	// How far the text of the last answer reached when the reader saw its end. Text that came since then and is under the view is
	// new. Thinking that folds takes its text away, and what comes after that counts from there. The place that waits for the
	// numbers and the buttons of the answer is not text.
	let seen = { key: '', reach: 0 };
	const TEXT = ':scope > :not(.tools-place, .card-place, .engine-card, .msg-tools)';
	function look() {
		if (!busy && !unread) return;
		const key = lastAnswer ? keyOf(lastAnswer) : '';
		const answer = messageOf(key);
		const last = answer && [...answer.querySelectorAll<HTMLElement>(TEXT)].findLast((node) => node.offsetHeight > 0);
		const bottom = last?.getBoundingClientRect().bottom ?? 0;
		const reach = answer && last ? bottom - answer.getBoundingClientRect().top : 0;
		if (seen.key !== key || reach < seen.reach) seen = { key, reach: seen.key === key ? reach : 0 };
		if (atEnd || !box || bottom <= box.getBoundingClientRect().bottom) {
			seen.reach = reach;
			unread = false;
		} else if (busy && reach > seen.reach + 1) unread = true;
	}

	// What closed over the end, as thinking that folds by itself, may bring the end to a reader who left it.
	let tall = 0;
	function meetEnd() {
		if (!box || !inner) return;
		const shorter = inner.offsetHeight < tall - 0.5;
		tall = inner.offsetHeight;
		if (shorter && !atEnd && !seeking && !holding && fromEnd(box) <= 2 && performance.now() - openedAt > 400) atEnd = true;
	}

	// The place of the last question in the content. What changed above it (a message that is drawn only now, a true height in
	// place of a guess) moves the page together with the text, at once, so the text stays where it is.
	let above: { key: string; at: number } | null = null;
	function keepPlace() {
		const key = lastQuestion ? keyOf(lastQuestion) : keys.at(-1);
		const element = messageOf(key);
		if (!box || !element || !key) return void (above = null);
		// Its place in the layout: a question may still be on its way there.
		const at = element.offsetTop;
		const by = above?.key === key ? at - above.at : 0;
		above = { key, at };
		if (!atEnd || Math.abs(by) < 0.4) return;
		box.scrollTop += by;
		way.shift(by);
		lastTop = box.scrollTop;
	}

	// The heights of messages are not whole numbers, and a scroll is. So while the rest of a conversation is drawn, every message
	// would move the text by a part of a pixel, one way and back. A little space over the list keeps the place of one message on the
	// same part of a pixel. This many pixels are whole in every scale of Windows (125%, 150%, 175%).
	const WHOLE_PX = 4;
	let steadyKey: string | undefined;
	let steadyAt: number | null = null;
	let lead = 0;
	// A box of its own: the browser keeps the text in its place when a box above it grows, and not when a margin does.
	let over = $state<HTMLElement | null>(null);
	function setLead(height: number) {
		lead = height;
		if (over) over.style.height = `${height}px`;
	}
	function keepSteady() {
		const element = busy || way.moving || view.complete(keys.length) ? null : messageOf(steadyKey);
		if (!inner || !element || inner.dataset.shifting !== undefined) return;
		// Its place in the list: the list itself may be on its way to another place.
		const at = lead + element.getBoundingClientRect().top - inner.getBoundingClientRect().top;
		steadyAt ??= at;
		const off = (((steadyAt - at) % WHOLE_PX) + WHOLE_PX) % WHOLE_PX;
		if (Math.min(off, WHOLE_PX - off) < 0.02) return;
		setLead((lead + off) % WHOLE_PX);
	}

	// A part that the reader opens, as the thinking or the whole height of a code block, stays under the pointer: at the end of the
	// list the page would run down after what opened.
	const PRESS_MS = 300;
	let pressed: { at: number; height: number } | null = null;
	function onPress(event: MouseEvent) {
		// A menu opens over the text and not in it.
		if (inner && event.target instanceof Element && event.target.closest('[aria-expanded]:not([aria-haspopup]), summary')) pressed = { at: performance.now(), height: inner.offsetHeight };
	}
	function keepPressed() {
		if (!pressed || !box || !inner) return;
		const { at, height } = pressed;
		pressed = null;
		if (performance.now() - at >= PRESS_MS || inner.offsetHeight <= height + 1) return;
		if (atEnd && fromEnd(box) > 2) leave();
		// The reader opened it, so it is not new.
		seen.reach = Infinity;
	}

	// Down to the end, or to a new question. The list is there at once, and the messages that show come to their places as pictures
	// (column.ts), so the way is smooth also while an answer begins. From far away only the last part of the way shows.
	const FAR = 1.5;
	async function toEnd(glide: boolean, ready: () => Promise<HTMLElement | null> = async () => null) {
		way.stop();
		const old = new Map(glide ? drawnMessages().map((node) => [node, node.getBoundingClientRect().top]) : []);
		view.showEnd(keys.length, visible(), keys, kinds);
		atEnd = true;
		const question = await ready();
		await tick();
		if (!box || !inner) return;
		box.scrollTop = box.scrollHeight;
		lastTop = box.scrollTop;
		const window = box.getBoundingClientRect();
		const far = FAR * window.height;
		// How far the messages go: as far as one of them that was here before. None is left when the list came from far away.
		const drawn = drawnMessages();
		const same = drawn.findLast((node) => old.has(node) && node !== question);
		const gone = same ? old.get(same)! - same.getBoundingClientRect().top : old.size ? far : 0;
		const by = Math.min(far, Math.max(-far, gone));
		// A question that was sent now leaves the message box, from its edge or from under it, and its answer goes with it.
		const edge = Math.min(window.bottom, composerField()?.getBoundingClientRect().top ?? Infinity);
		const from = question ? Math.max(by, edge - question.getBoundingClientRect().bottom) : by;
		let passed = false;
		const parts = [];
		for (const node of inner.children) {
			if (!(node instanceof HTMLElement) || !node.offsetHeight) continue;
			const sent = node === question;
			passed ||= sent;
			const start = passed ? from : by;
			const { top, bottom } = node.getBoundingClientRect();
			const shows = bottom + Math.max(0, start) > window.top && top + Math.min(0, start) < window.bottom;
			if (sent || (shows && Math.abs(start) > 0.5)) parts.push({ node, by: start, fades: sent });
		}
		bring(inner, parts, springs.smooth);
	}
	const drawnMessages = () => [...(inner?.querySelectorAll<HTMLElement>(':scope > [data-message]') ?? [])];

	// An answer begins. A new question goes to the top of the list, and its answer is written under it.
	let ranIn: string | undefined;
	$effect(() => {
		const now = running;
		const id = conversationId;
		untrack(() => {
			const here = ranIn === id;
			ranIn = id;
			// A summary that the reader asked for writes no answer.
			if (now?.message && !now.resumed && !now.watching) void begin(here);
			else if (!now && here) endedAt = performance.now();
		});
	});
	async function begin(here: boolean) {
		const answer = turns.at(-1);
		if (!here && !atEnd) return;
		const text = answer?.kind === 'answer' && answer.parts.some(({ message, results }) => message.content || message.reasoning || results.length > 0);
		if (answer?.kind !== 'answer' || text) return here ? toEnd(true) : undefined;
		await toEnd(here, async () => {
			roomy = answer.id;
			// The question is drawn before its height is known.
			await tick();
			asked = questionHeight();
			const key = lastQuestion && keyOf(lastQuestion);
			if (chat.sent !== key) return null;
			chat.sent = '';
			return messageOf(key);
		});
	}

	// The drawn messages report their height, so the space of the hidden ones is right after the first look.
	$effect(() => {
		const element = box;
		if (!element) return;
		const content = inner;
		if (!content) return;
		// It runs after the layout and before the paint, so the text never shows in a wrong place.
		const changed = () => {
			keepPressed();
			keepSteady();
			keepPlace();
			meetEnd();
			follow(smooth());
			look();
			shownEnd = element.scrollHeight - element.clientHeight;
		};
		const observer = new ResizeObserver((entries) => {
			if (view.measured(entries)) measure();
			changed();
		});
		content.addEventListener(COLUMN_CHANGE, changed);
		const watch = () => element.querySelectorAll<HTMLElement>('.msgs-inner > [data-message]').forEach((item) => observer.observe(item));
		const mutations = new MutationObserver(watch);
		mutations.observe(content, { childList: true });
		observer.observe(content);
		watch();
		// A list of another size shows other messages. When only the message box took a line or gave one back, the text goes with its
		// edge. A window that changes its size does not wait.
		let was = { width: 0, height: 0, window: 0 };
		const size = new ResizeObserver(() => {
			const now = { width: element.offsetWidth, height: element.offsetHeight, window: innerHeight };
			const line = now.width === was.width && now.window === was.window;
			if (line && end) rise(end, was.height - now.height, springs.snappy, false);
			was = now;
			measure();
			follow(way.moving || line);
			shownEnd = element.scrollHeight - element.clientHeight;
		});
		size.observe(element);
		return () => {
			observer.disconnect();
			mutations.disconnect();
			size.disconnect();
			content.removeEventListener(COLUMN_CHANGE, changed);
		};
	});

	// A conversation opens where the reader left it since the window started, or at its end. The messages to draw are chosen before
	// the page changes, so nothing is drawn twice.
	let place: Place | null = null;
	$effect.pre(() => {
		const id = conversationId ?? '';
		untrack(() => {
			way.stop();
			roomy = '';
			unread = false;
			above = null;
			openedAt = performance.now();
			place = view.open(id, visible(), keys, kinds);
			atEnd = place === null;
			steadyKey = place?.key ?? keys.at(-1);
			steadyAt = null;
			setLead(0);
		});
	});
	$effect(() => {
		void conversationId;
		untrack(() => void arrive());
	});

	// All of it happens before the first picture. A guess that was too high leaves an empty part, and more messages fill it.
	async function arrive() {
		const id = conversationId;
		while (box && id === conversationId) {
			const edge = box.getBoundingClientRect();
			const from = place && box.querySelector(`[data-message="${CSS.escape(place.key)}"]`);
			if (place && from) box.scrollTop += from.getBoundingClientRect().top - edge.top - place.offset;
			else box.scrollTop = box.scrollHeight;
			lastTop = box.scrollTop;
			const drawn = box.querySelectorAll('.msgs-inner > [data-message]');
			const top = drawn[0]?.getBoundingClientRect().top ?? 0;
			const bottom = drawn[drawn.length - 1]?.getBoundingClientRect().bottom ?? 0;
			if (view.start > 0 && top > edge.top) view.add('above');
			else if (view.end < keys.length && bottom < edge.bottom) view.add('below');
			else break;
			await tick();
		}
		measure();
	}

	// Messages were added or removed: the window keeps its place, or follows the end.
	$effect(() => {
		const count = keys.length;
		untrack(() => {
			if (atEnd) view.showEnd(count, visible(), keys, kinds);
			else view.clamp(count);
			measure();
		});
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
	let seeking = 0;
	async function goTo(message: string) {
		seeking++;
		try {
			await seek(message);
		} finally {
			seeking--;
		}
	}
	async function seek(message: string) {
		const mine = ++trip;
		// The words may be in another version of an answer.
		if (!chat.reveal(message)) return;
		leave();
		atEnd = false;
		await tick();
		let still = 0;
		for (let frames = 0; still < 4 && frames < 120 && mine === trip && box && finding; frames++) {
			const at = turns.findIndex((turn) => (turn.kind === 'user' ? turn.message.id === message : turn.parts.some((part) => part.message.id === message || part.results.some((result) => result.id === message))));
			if (at < 0) return;
			const key = CSS.escape(keys[at] ?? '');
			let element = box.querySelector(`[data-message="${key}"]`);
			if (!element) {
				view.showAt(at, box.clientHeight, keys, kinds);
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

<div class={['msgs-wrap', scrolled && 'scrolled']}>
	<div class={['msgs', atEnd && 'pinned']} bind:this={box} onscroll={onScroll} onwheel={onWheel} onpointerdown={onPointerDown} onclickcapture={onPress} role="log" aria-label={i18n.t('chat.messages')} aria-live="off">
		<div bind:this={over} aria-hidden="true"></div>
		<div class="msgs-inner" data-column bind:this={inner} style:--asked="{asked}px">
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
						<AssistantMessage answer={turn} versions={siblingsOf(conversation.messages, turn.id)} {settings} {running} last={turn === lastAnswer} {busy} followCode={settings.autoScroll && atEnd} roomy={turn.id === roomy && !places.has(turn.last.id)} {notes} noted={(id) => places.has(id)} />
						{@render notes(turn.last.id)}
					{/if}
				{/each}
				{#if space.after > 0}<div class="spacer" style:height="{space.after}px" aria-hidden="true"></div>{/if}
			{/if}
		</div>
	</div>
	{#if !atEnd}
		<div class="end-place" bind:this={end}>
			<div in:pop out:pop><IconButton icon="down" class={['to-end', unread && 'unread']} label={i18n.t(unread ? 'chat.toBottomNew' : 'chat.toBottom')} onclick={() => void toEnd(true)} /></div>
		</div>
	{/if}
</div>

<style>
	/* The area that scrolls goes on under the open list (ChatScreen), so only the messages in it move when the list opens. */
	.msgs-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); }
	/* The answer to the last question takes its height from the height of the list (AssistantMessage). */
	.msgs { flex: 1; overflow: auto; container-type: size; padding: 28px 24px 12px; --list-now: inherit; padding-inline: calc(24px + var(--list-now)) calc(24px - var(--bar, 0px)); }
	/* Text that goes under the head or the message box fades there. The two layers leave the scroll bar free and take no press. */
	.msgs-wrap::before, .msgs-wrap::after { content: ''; position: absolute; z-index: 1; inset-inline: 0 14px; height: 18px; pointer-events: none; }
	.msgs-wrap::before { top: 0; background: linear-gradient(var(--surface), transparent); opacity: 0; transition: opacity var(--m-fast); }
	.msgs-wrap.scrolled::before { opacity: 1; }
	.msgs-wrap::after { bottom: 0; background: linear-gradient(transparent, var(--surface)); }
	.msgs-inner { position: relative; max-width: var(--read-w); margin: 0 auto; display: flex; flex-direction: column; gap: 24px; font-size: calc(var(--fs-body) * var(--chat-scale, 1)); }
	/* A part of a message closes: what still goes up from under the end does not make the list longer meanwhile. */
	.msgs-inner:global([data-shifting]) { overflow-y: clip; }
	/* At the end the list follows the end itself; in the middle the browser keeps the text in place (scroll anchoring). */
	.msgs.pinned { overflow-anchor: none; }
	/* The browser keeps a message in place, never a spacer whose height is only a guess. */
	.spacer { flex: none; overflow-anchor: none; }
	.system { border: 1px solid transparent; border-radius: var(--r-s); padding: 10px 14px; font-size: .9em; color: var(--text-2); background: var(--inner); }
	.system .sys-title { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; }
	.system .sys-title :global(svg.i) { width: 14px; height: 14px; }
	.system p { margin: 4px 0 0; white-space: pre-wrap; line-height: 1.7; }
	.end-place { position: absolute; z-index: 2; bottom: 12px; --list-now: inherit; inset-inline: var(--list-now) 0; display: grid; justify-items: center; pointer-events: none; }
	.msgs-wrap :global(.to-end) { position: relative; pointer-events: auto; background: var(--surface); border: 1px solid var(--border); border-radius: 50%; --corner: round; box-shadow: var(--shadow-sm); }
	.msgs-wrap :global(.to-end.unread)::after { content: ''; position: absolute; top: -1px; inset-inline-end: -1px; width: 9px; height: 9px; border-radius: 50%; --corner: round; background: var(--accent); border: 2px solid var(--surface); box-sizing: content-box; animation: fade var(--m-fast) var(--ease); }
	.msgs-wrap :global(.to-end:hover) { background: var(--surface-2); }
</style>
