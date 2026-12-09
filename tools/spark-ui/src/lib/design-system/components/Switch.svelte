<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLInputAttributes, 'type' | 'checked' | 'role'> {
		checked?: boolean;
		onchange?: (event: Event & { currentTarget: HTMLInputElement }) => void;
	}

	let { checked = $bindable(false), class: className, ...rest }: Props = $props();
</script>

<label class={['switch', className]}>
	<input type="checkbox" role="switch" bind:checked {...rest} />
	<span class="track" aria-hidden="true"><span class="thumb"></span></span>
</label>

<style>
	.switch { position: relative; display: inline-flex; width: 44px; height: 26px; flex: none; }
	.switch input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; z-index: 1; }
	.track { position: relative; width: 44px; height: 26px; border-radius: 999px; border: 1px solid var(--control-border); background: var(--surface-2); transition: background var(--m-fast) var(--ease), border-color var(--m-fast); }
	.thumb { position: absolute; top: 3px; inset-inline-start: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--text-2); transition: transform var(--m-fast) var(--ease), background var(--m-fast); }
	.switch input:checked + .track { background: var(--accent); border-color: var(--accent); }
	.switch input:checked + .track .thumb { background: var(--on-accent); transform: translateX(18px); }
	.switch:dir(rtl) input:checked + .track .thumb { transform: translateX(-18px); }
	.switch input:focus-visible + .track { outline: 2px solid var(--focus); outline-offset: 2px; }
	.switch input:disabled { cursor: default; }
	.switch input:disabled + .track { opacity: .5; }
</style>
