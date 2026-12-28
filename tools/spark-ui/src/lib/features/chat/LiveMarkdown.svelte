<script lang="ts">
	import { liveLines, linesOf } from './live-markdown';

	// The formatted look of the message box (3.20). It lies exactly over the text field, whose own letters are hidden:
	// each line takes the room of its source text, so the cursor of the field stays in the right place.
	interface Props {
		field: HTMLTextAreaElement | null;
		text: string;
	}

	let { field, text }: Props = $props();
	let selection = $state<{ start: number; end: number } | null>(null);
	let width = $state(0);
	let scroll = $state(0);
	let selected = $state(false);

	const lines = $derived(liveLines(text));
	const active = $derived(selection ? linesOf(text, selection.start, selection.end) : null);

	$effect(() => {
		const element = field;
		if (!element) return;
		const select = () => {
			const { selectionStart: start, selectionEnd: end } = element;
			selected = start !== end;
			selection = document.activeElement === element ? { start, end } : null;
		};
		const move = () => (scroll = element.scrollTop);
		const size = new ResizeObserver(() => {
			width = element.clientWidth;
			move();
		});
		size.observe(element);
		document.addEventListener('selectionchange', select);
		element.addEventListener('input', select);
		element.addEventListener('select', select);
		element.addEventListener('focus', select);
		element.addEventListener('blur', select);
		element.addEventListener('scroll', move);
		select();
		return () => {
			size.disconnect();
			document.removeEventListener('selectionchange', select);
			element.removeEventListener('input', select);
			element.removeEventListener('select', select);
			element.removeEventListener('focus', select);
			element.removeEventListener('blur', select);
			element.removeEventListener('scroll', move);
		};
	});

	// A formatted line that needs more rows than its source (bold letters are wider) stays as written.
	function fits(node: HTMLElement) {
		const check = () => {
			const look = node.querySelector<HTMLElement>('.look');
			if (look) node.classList.toggle('tall', look.offsetHeight > node.offsetHeight + 1);
		};
		$effect(() => {
			void text;
			void width;
			void active;
			check();
		});
	}
</script>

<div class="live" data-selecting={selected || undefined} aria-hidden="true" style:width="{width}px">
	<div class="lines" style:transform="translateY({-scroll}px)">
		{#each lines as line, index (index)}
			{@const writing = active !== null && index >= active.from && index <= active.to}
			<div class={['line', writing && 'writing']} use:fits>
				<span class="source">{line.source || '​'}</span>
				{#if !writing}
					<span class={['look', line.kind]} data-depth={line.depth} style:--depth={line.kind === 'heading' ? 0 : line.depth}
						>{#if line.mark}<span class="mark">{line.mark}</span>{/if}<span class="words"
							>{#each line.parts as part, at (at)}<span class={[part.strong && 'strong', part.em && 'em', part.strike && 'strike', part.code && 'code', part.link && 'link']}>{part.text}</span>{/each}</span
						></span
					>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.live { position: absolute; inset-block: 0; inset-inline-start: 0; overflow: hidden; pointer-events: none; padding: 4px 10px; font-size: 16px; line-height: 1.6; }
	.live[data-selecting] { opacity: 0; }
	@media (forced-colors: active) {
		.live { display: none; }
	}
	.line { position: relative; white-space: pre-wrap; overflow-wrap: break-word; }
	.source { visibility: hidden; }
	.writing .source, .line:global(.tall) .source { visibility: visible; }
	.look { position: absolute; inset-block-start: 0; inset-inline: 0; display: flex; gap: 8px; padding-inline-start: calc(var(--depth) * 18px); }
	.line:global(.tall) .look { visibility: hidden; }
	.words { flex: 1; min-width: 0; }
	.mark { color: var(--text-2); }
	.heading { font-weight: 600; font-family: var(--font-display); }
	.heading[data-depth='1'] { font-size: 1.15em; line-height: 24px; }
	.heading[data-depth='2'] { font-size: 1.08em; line-height: 24px; }
	.quote .words { border-inline-start: 3px solid var(--border); padding-inline-start: 10px; color: var(--text-2); }
	.fence { font: 12px/24px var(--font-mono); color: var(--text-2); border-block-end: 1px solid var(--border); }
	.look.code { font: 13px/24px var(--font-mono); direction: ltr; background: var(--code-bg); }
	.rule .words { align-self: center; height: 1px; margin-block-start: 12px; background: var(--border); }
	.strong { font-weight: 600; }
	.em { font-style: italic; }
	.strike { text-decoration: line-through; }
	.words .code { font: .86em var(--font-mono); background: var(--surface-2); padding-inline: 4px; border-radius: var(--r-s); }
	.link { color: var(--accent); text-decoration: underline; }
</style>
