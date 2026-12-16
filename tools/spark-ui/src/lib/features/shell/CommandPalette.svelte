<script lang="ts">
	import { Dialog } from 'bits-ui';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { filterCommands, groupOrder, type Command, type CommandGroup } from './commands';

	interface Props {
		open: boolean;
		commands: readonly Command[];
	}

	let { open = $bindable(false), commands }: Props = $props();
	const i18n = useI18n();
	const scope = useUiScope();
	const listId = $props.id();
	let query = $state('');
	let selected = $state(0);
	let input = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLElement | null>(null);

	const groupLabel = (group: CommandGroup) => i18n.t(`palette.group.${group}`);
	const results = $derived(filterCommands(commands, query, groupLabel));
	const groups = $derived(groupOrder.map((group) => ({ group, items: results.filter((command) => command.group === group) })).filter((entry) => entry.items.length > 0));
	const optionId = (index: number) => `${listId}-option-${index}`;
	// The arrow key caps of the footer.
	const arrowUp = String.fromCodePoint(0x2191);
	const arrowDown = String.fromCodePoint(0x2193);
	// The separator before a hint, as in the prototype.
	const middleDot = String.fromCodePoint(0xb7);

	// A new search starts at the first result.
	$effect(() => {
		void query;
		selected = 0;
	});

	$effect(() => {
		if (!open) query = '';
	});

	// The chosen row stays in view while the arrows move it.
	$effect(() => {
		list?.querySelector(`#${CSS.escape(optionId(selected))}`)?.scrollIntoView({ block: 'nearest' });
	});

	function choose(command: Command | undefined) {
		if (!command) return;
		open = false;
		command.run();
	}

	function keydown(event: KeyboardEvent) {
		const last = results.length - 1;
		if (event.key === 'ArrowDown') selected = Math.min(last, selected + 1);
		else if (event.key === 'ArrowUp') selected = Math.max(0, selected - 1);
		else if (event.key === 'Home' && event.ctrlKey) selected = 0;
		else if (event.key === 'End' && event.ctrlKey) selected = Math.max(0, last);
		else if (event.key === 'Enter') choose(results[selected]);
		else return;
		event.preventDefault();
	}

	function indexOf(command: Command): number {
		return results.indexOf(command);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content
			onOpenAutoFocus={(event) => {
				event.preventDefault();
				input?.focus();
			}}
		>
			{#snippet child({ props })}
				<div class="overlay" dir={scope.dir} lang={scope.locale}>
					<div {...props} class="palette" aria-label={i18n.t('palette.open')}>
						<div class="pal-input">
							<Icon name="search" />
							<input
								bind:this={input}
								bind:value={query}
								role="combobox"
								aria-label={i18n.t('palette.open')}
								aria-expanded="true"
								aria-controls={listId}
								aria-autocomplete="list"
								aria-activedescendant={results.length ? optionId(selected) : undefined}
								placeholder={i18n.t('palette.placeholder')}
								autocomplete="off"
								spellcheck="false"
								onkeydown={keydown}
							/>
							<kbd>Esc</kbd>
						</div>
						<!-- The list scrolls, so it takes a tab stop of its own and answers the same keys as the search field (a listbox with aria-activedescendant). -->
						<div
							class={['pal-list', results.length === 0 && 'is-empty']}
							bind:this={list}
							role="listbox"
							id={listId}
							tabindex="0"
							aria-label={i18n.t('palette.results')}
							aria-activedescendant={results.length ? optionId(selected) : undefined}
							onkeydown={keydown}
						>
							{#each groups as entry (entry.group)}
								<div role="group" aria-label={groupLabel(entry.group)}>
									<div class="pal-group" aria-hidden="true">{groupLabel(entry.group)}</div>
									{#each entry.items as command (command.id)}
										{@const index = indexOf(command)}
										<!-- Focus stays on the search field or the list, and the arrows move the choice, so rows take no tab stop. -->
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<div
											class="pal-item"
											role="option"
											id={optionId(index)}
											tabindex="-1"
											aria-selected={index === selected}
											onclick={() => choose(command)}
											onmousemove={() => (selected = index)}
										>
											<Icon name={command.icon} />
											<bdi>{command.label}</bdi>
											{#if command.hint}<span class="hint">{middleDot} {command.hint}</span>{/if}
											{#if command.soon}<span class="soon">{i18n.t('palette.soon')}</span>{/if}
											{#if command.keys}<kbd>{command.keys}</kbd>{/if}
										</div>
									{/each}
								</div>
							{/each}
						</div>
						{#if results.length === 0}<div class="pal-group pal-empty">{i18n.t('palette.empty')}</div>{/if}
						<div class="sr-only" aria-live="polite">{query ? i18n.t('palette.count', { count: results.length }) : ''}</div>
						<div class="pal-foot" aria-hidden="true">
							<span><kbd>{arrowUp}</kbd> <kbd>{arrowDown}</kbd> {i18n.t('palette.move')}</span>
							<span><kbd>Enter</kbd> {i18n.t('palette.choose')}</span>
							<span><kbd>Esc</kbd> {i18n.t('palette.close')}</span>
						</div>
					</div>
				</div>
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	.overlay { position: fixed; inset: var(--title-h) 0 0; z-index: 80; background: var(--overlay); display: flex; justify-content: center; align-items: flex-start; padding-top: max(12px, calc(11vh - var(--title-h))); animation: fade var(--m-dialog) var(--ease); }
	.palette { width: 620px; max-width: calc(100vw - 48px); background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--r-card); box-shadow: var(--shadow); overflow: hidden; }
	.pal-input { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--border); }
	.pal-input :global(svg.i) { color: var(--text-2); }
	.pal-input input { flex: 1; border: 0; outline: 0; background: transparent; font-size: 15px; }
	.pal-list { max-height: 400px; overflow: auto; padding: 6px; }
	/* A short window (200% zoom): the list ends inside the window. */
	/* A short window (200% zoom): the list takes what is left between the field and the keys line, so the whole palette fits. */
	@media (max-height: 560px) {
		.overlay { padding-top: 4vh; }
		/* The overlay starts under the title bar: the palette takes the room left in it. */
		.palette { display: flex; flex-direction: column; max-height: calc(100% - 8px); }
		.pal-list { flex: 1 1 auto; min-height: 0; max-height: none; }
	}
	.pal-list:focus-visible { outline-offset: -2px; border-radius: 0; }
	.pal-list.is-empty { padding: 0; }
	/* The list padding and the group padding together, as the prototype shows the message inside the list. */
	.pal-empty { padding: 16px 16px 10px; }
	.pal-group { font-size: 11.5px; font-weight: 600; color: var(--text-2); padding: 10px 10px 4px; }
	.pal-item { display: flex; align-items: center; gap: 10px; width: 100%; height: 38px; padding-inline: 10px; border-radius: 8px; font-size: 13.5px; text-align: start; cursor: pointer; }
	.pal-item :global(svg.i) { color: var(--text-2); width: 17px; height: 17px; }
	.pal-item .hint { color: var(--text-2); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.pal-item .soon { font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--fill); border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
	.pal-item kbd, .pal-item .soon { margin-inline-start: auto; }
	.pal-item .soon + kbd { margin-inline-start: 6px; }
	.pal-item[aria-selected='true'] { background: var(--accent-soft); }
	.pal-item[aria-selected='true'] :global(svg.i) { color: var(--accent); }
	.pal-foot { display: flex; gap: 14px; padding: 8px 14px; border-top: 1px solid var(--border); font-size: 11.5px; color: var(--text-2); }
</style>
