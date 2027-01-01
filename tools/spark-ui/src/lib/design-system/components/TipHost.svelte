<script lang="ts">
	import { flushSync, onMount } from 'svelte';
	import { alreadyShown, isCut, isHelp } from '../tip';
	import { layerOpen } from '../frame';

	// Shows the words of every element that has data-tip: under it, after the pointer rested on it for a moment or the keyboard came
	// to it. One host listens for the whole window, so a long list costs nothing. It stands above windows and menus (popover).
	const WAIT_MS = 500;
	// The "?" beside a name is there only to be asked, so it answers sooner.
	const HELP_MS = 80;
	// After a tip closed, the next one comes at once: the user is reading them.
	const NEXT_MS = 400;
	// The pointer may leave its element for the tip, for example to read it at a high zoom (WCAG 1.4.13).
	const LEAVE_MS = 120;
	const GAP = 6;
	const EDGE = 8;
	// Over this size an element is an area, and its tip stands at the pointer.
	const AREA = { width: 260, height: 72 };
	const PRESSABLE = 'a, button, input, select, textarea, label, summary, [tabindex]';

	let node: HTMLElement;
	let name = $state('');
	let words = $state('');
	let keys = $state('');
	let open = $state(false);
	let help = $state(false);
	let above = $state(false);
	let arrow = $state(0);

	onMount(() => {
		let owner: HTMLElement | null = null;
		let next: HTMLElement | null = null;
		// The user pressed this one, so its tip waits until the pointer comes back.
		let pressed: HTMLElement | null = null;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let watch: ReturnType<typeof setInterval> | undefined;
		let closedAt = -Infinity;
		let byKeyboard = false;
		let pointer = { x: 0, y: 0 };
		// What the pointer stands over. When an area scrolls under a pointer that stands still, or a press opens a menu there, other
		// elements come under it by themselves: nobody asked for their words, so no tip opens until the pointer moves. What the pointer
		// moved to before that, and is still over, keeps its tip: a scroll often ends just after the pointer arrives.
		let under: EventTarget | null = null;
		let waits = false;
		const changes = new MutationObserver(() => owner && (read(owner) ? place(owner) : hide()));

		function read(from: HTMLElement): boolean {
			const text = from.dataset.tip?.trim() ?? '';
			help = isHelp(from);
			const shown = !text || (!help && alreadyShown(from, text)) ? '' : text;
			const shortcut = from.dataset.tipKeys ?? '';
			if (!shown && !shortcut) return false;
			name = from.dataset.tipName && isCut(from) ? from.dataset.tipName : '';
			words = shown;
			keys = shortcut;
			return true;
		}

		function show(from: HTMLElement) {
			next = null;
			if (!from.isConnected || from.getAttribute('aria-expanded') === 'true' || !read(from)) return hide();
			// Beside an open menu a tip would take the Escape that closes the menu.
			if (!from.closest('[role="menu"]') && layerOpen('[role="menu"]')) return hide();
			owner = from;
			flushSync(() => (open = true));
			if (!node.matches(':popover-open')) node.showPopover();
			place(from);
			changes.disconnect();
			changes.observe(from, { attributes: true, attributeFilter: ['data-tip', 'data-tip-name', 'data-tip-keys', 'aria-expanded'] });
			clearInterval(watch);
			// The element can leave the page under a pointer that does not move.
			watch = setInterval(() => !from.checkVisibility() && hide(), 250);
		}

		function place(from: HTMLElement) {
			flushSync();
			const box = from.getBoundingClientRect();
			const { offsetWidth: width, offsetHeight: height } = node;
			const wide = !byKeyboard && box.width > AREA.width;
			const tall = !byKeyboard && box.height > AREA.height;
			const middle = wide ? pointer.x : box.left + box.width / 2;
			const under = tall ? pointer.y + 18 : box.bottom + GAP;
			const over = (tall ? pointer.y - 8 : box.top) - GAP - height;
			// An explanation stands over its sign, so the way down to the next sign is free.
			above = ((help || from.dataset.tipSide === 'top') && over >= EDGE) || under + height > innerHeight - EDGE;
			const left = Math.max(EDGE, Math.min(innerWidth - EDGE - width, middle - width / 2));
			arrow = Math.round(Math.max(14, Math.min(width - 14, middle - left)) - 5);
			node.style.left = `${left.toFixed(1)}px`;
			node.style.top = `${(above ? Math.max(EDGE, over) : under).toFixed(1)}px`;
			node.style.transformOrigin = `${(middle - left).toFixed(0)}px ${above ? '100%' : '0'}`;
		}

		function hide() {
			clearTimeout(timer);
			clearInterval(watch);
			changes.disconnect();
			next = null;
			if (!owner) return;
			owner = null;
			open = false;
			closedAt = performance.now();
			if (node.matches(':popover-open')) node.hidePopover();
		}

		const waitOf = (from: HTMLElement) => (isHelp(from) ? HELP_MS : WAIT_MS);

		function still() {
			waits = true;
			closedAt = -Infinity;
			const from = next;
			if (!from || byKeyboard) return;
			clearTimeout(timer);
			timer = setTimeout(() => (from.contains(document.elementFromPoint(pointer.x, pointer.y)) ? show(from) : (next = null)), waitOf(from));
		}

		function plan(from: HTMLElement) {
			if (from === owner || from === next) return void (from === owner && clearTimeout(timer));
			clearTimeout(timer);
			next = from;
			if (owner || performance.now() - closedAt < NEXT_MS) show(from);
			else timer = setTimeout(() => show(from), waitOf(from));
		}

		function leave() {
			clearTimeout(timer);
			next = null;
			if (owner) timer = setTimeout(hide, LEAVE_MS);
		}

		const ownerOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null);
		const stop = new AbortController();
		const on = <K extends keyof WindowEventMap>(name: K, run: (event: WindowEventMap[K]) => void) => addEventListener(name, run, { capture: true, passive: true, signal: stop.signal });

		// The tip takes no presses, so it never stands in the way of what is under it. The pointer may rest on it where there is
		// nothing to press, and everywhere on an explanation, which has a few lines to read.
		let resting = false;
		function onTip(target: EventTarget | null): boolean {
			if (!owner || byKeyboard || (!help && target instanceof Element && target.closest(PRESSABLE))) return false;
			const box = node.getBoundingClientRect();
			return pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom;
		}
		on('pointermove', (event) => {
			const moved = event.clientX !== pointer.x || event.clientY !== pointer.y;
			pointer = { x: event.clientX, y: event.clientY };
			if (waits && moved) {
				waits = false;
				const from = event.pointerType === 'touch' || event.buttons ? null : ownerOf(event.target);
				if (from && from !== pressed) plan(from);
			}
			if (!owner) return void (resting = false);
			const was = resting;
			resting = onTip(event.target);
			if (resting) clearTimeout(timer);
			else if (was) {
				// What was under the tip is under the pointer now.
				const from = ownerOf(event.target);
				if (from && from !== owner && from !== pressed) plan(from);
				else if (from !== owner) leave();
			}
		});
		on('pointerover', (event) => {
			under = event.target;
			if (event.pointerType === 'touch' || event.buttons) return;
			if (waits && event.clientX === pointer.x && event.clientY === pointer.y) {
				if (next && ownerOf(event.target) !== next) {
					clearTimeout(timer);
					next = null;
				}
				return;
			}
			waits = false;
			pointer = { x: event.clientX, y: event.clientY };
			const from = ownerOf(event.target);
			if (from !== pressed) pressed = null;
			if (help && from !== owner && onTip(event.target)) return clearTimeout(timer);
			if (from && from !== pressed) {
				byKeyboard = false;
				plan(from);
			} else if (!onTip(event.target)) leave();
		});
		on('pointerdown', (event) => {
			byKeyboard = false;
			const from = ownerOf(event.target);
			if (from && isHelp(from)) {
				// A press asks for the explanation too. It never takes it away from a mouse, and a finger closes it with a second press.
				pointer = { x: event.clientX, y: event.clientY };
				if (event.pointerType === 'touch' && owner === from) hide();
				else if (owner !== from) show(from);
				else clearTimeout(timer);
				return;
			}
			pressed = from;
			pointer = { x: event.clientX, y: event.clientY };
			hide();
			waits = true;
		});
		on('focusin', (event) => {
			const from = ownerOf(event.target);
			if (byKeyboard && from && from === event.target) plan(from);
		});
		on('focusout', () => byKeyboard && leave());
		on('scroll', (event) => {
			if (!(event.target instanceof Node)) return;
			if (owner && event.target.contains(owner)) hide();
			if (under instanceof Node && event.target.contains(under)) still();
		});
		on('wheel', () => owner && hide());
		on('blur', (event) => event.target === window && hide());
		addEventListener(
			'keydown',
			(event) => {
				if (event.key === 'Escape' && owner) {
					// Escape closes the tip and nothing behind it.
					event.stopPropagation();
					event.preventDefault();
					return hide();
				}
				const from = event.key === 'Enter' || event.key === ' ' ? ownerOf(event.target) : null;
				if (from && isHelp(from)) {
					byKeyboard = true;
					return owner !== from && show(from);
				}
				byKeyboard = event.key === 'Tab' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End';
				if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) hide();
			},
			{ capture: true, signal: stop.signal }
		);
		return () => {
			hide();
			stop.abort();
		};
	});
</script>

<!-- A screen reader has the same words from the element itself. -->
<div bind:this={node} class={['tip', help && 'help', above && 'above']} popover="manual" aria-hidden="true" data-fades="menu">
	{#if help}<span class="arrow" style:left="{arrow}px"></span>{/if}
	{#if words}<span dir="auto">{#if name}<bdi class="whole">{name}</bdi>{/if}{words}</span>{/if}
	{#if keys}<span class="keys">{#each keys.split('+') as key (key)}<kbd>{key}</kbd>{/each}</span>{/if}
</div>

<style>
	.tip { position: fixed; inset: auto; margin: 0; pointer-events: none; max-width: min(320px, calc(100vw - 16px)); padding: 6px 10px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--float); color: var(--text); box-shadow: var(--float-shadow); font-size: 13px; line-height: 1.5; overflow: visible; overflow-wrap: anywhere; white-space: pre-line; }
	.tip:popover-open { display: flex; align-items: center; gap: 8px; }
	.whole { display: block; font-weight: 600; }
	/* An explanation of a few lines, with an arrow to the sign it belongs to. */
	.tip.help { max-width: min(340px, calc(100vw - 16px)); padding: 10px 14px; border-radius: var(--r-m); line-height: 1.6; }
	.arrow { position: absolute; top: -5px; width: 10px; height: 10px; rotate: 45deg; background: inherit; }
	.above > .arrow { top: auto; bottom: -5px; }
	.keys { display: inline-flex; gap: 3px; direction: ltr; }
</style>
