<script lang="ts">
	import { Dialog } from 'bits-ui';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import { slidingMark } from '$lib/design-system/mark.svelte';
	import { highlight, whenLabel } from '$lib/features/chat/groups';
	import { foldSearch } from '$lib/features/chat/search';
	import type { SettingEntry } from '$lib/features/settings/setting-index';
	import { useI18n, useLevel, useUiScope } from '$lib/state/ui-scope';
	import { buildCommands, conversationCommand, filterCommands, groupOrder, settingCommand, type Command, type CommandContext, type CommandGroup, type FoundConversation } from './commands';
	import type { SearchIn } from './shell.svelte';

	// The one search window (2.3, 3.5): commands, models, settings and places, and every conversation with its messages.
	// Ctrl+K and the title bar open it on everything, and the search button of the conversation list on the conversations.
	interface Props {
		open: boolean;
		searchIn: SearchIn;
		context: CommandContext;
		conversations: readonly FoundConversation[];
		// Looks in the names and in the messages of all the conversations.
		search: (text: string, signal: AbortSignal) => Promise<readonly FoundConversation[]>;
		go: (href: string) => void;
		// Opens a conversation at a message that has the words.
		find: (id: string, query: string, message: string) => void;
		// Opens the topic of a setting and marks the setting.
		showSetting: (entry: SettingEntry) => void;
		// The words typed before the window was there.
		early: () => string;
	}

	let { open = $bindable(false), searchIn = $bindable('all'), context, conversations, search, go, find, showSetting, early }: Props = $props();
	const i18n = useI18n();
	const scope = useUiScope();
	const level = useLevel();
	const listId = $props.id();
	// With everything on, the conversations take a part of the window, and one more row opens the rest.
	const FEW = 6;
	// Without a search the window shows the newest conversations, not thousands of rows.
	const MOST = 100;
	const SETTINGS = 12;
	let query = $state('');
	let selected = $state(0);
	let input = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	let found = $state.raw<{ term: string; items: readonly FoundConversation[]; failed?: boolean } | null>(null);
	let now = $state(Date.now());

	const term = $derived(query.trim());
	const commands = $derived(buildCommands(context));
	const groupLabel = (group: CommandGroup) => i18n.t(`palette.group.${group}`);
	const words = $derived({ now: i18n.t('chat.now'), yesterday: i18n.t('chat.yesterday') });

	// The names match at once. The messages are in the manager, so its answer comes after a short pause in typing.
	$effect(() => {
		const text = term;
		if (!open || !text) return;
		void conversations;
		const request = new AbortController();
		const timer = setTimeout(() => {
			search(text, request.signal).then(
				(items) => {
					if (!request.signal.aborted) found = { term: text, items };
				},
				() => {
					if (!request.signal.aborted) found = { term: text, items: [], failed: true };
				}
			);
		}, 150);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	});
	// The list of all the settings loads with the first search.
	let index = $state.raw<typeof import('$lib/features/settings/setting-index') | null>(null);
	$effect(() => {
		if (open && term && !index) void import('$lib/features/settings/setting-index').then((module) => (index = module));
	});
	const answered = $derived(found?.term === term && !found.failed);
	const newest = $derived([...conversations].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0)));
	const matches = $derived.by(() => {
		if (!term) return searchIn === 'conversations' ? newest.slice(0, MOST) : [];
		if (answered && found) return found.items;
		const needle = foldSearch(term);
		return newest.filter((item) => foldSearch(item.name || i18n.t('chat.untitled')).includes(needle));
	});

	const results = $derived.by(() => {
		const rows = matches.map((item) => conversationCommand({ t: i18n.t, go }, item, term ? (id, message) => find(id, term, message) : undefined));
		if (searchIn === 'conversations') return rows;
		if (!term) return filterCommands(commands, '', groupLabel);
		const few = rows.slice(0, FEW);
		if (rows.length > FEW) few.push({ id: 'conversations.more', group: 'conversations', icon: 'search', label: i18n.t('palette.moreChats', { count: rows.length }), run: () => (searchIn = 'conversations') });
		const others = filterCommands(commands.filter((command) => !command.id.startsWith('conv.')), query, groupLabel);
		const settings = (index?.findSettings(term, i18n.locale) ?? []).slice(0, SETTINGS).map((entry) => settingCommand({ t: i18n.t, level: level.current }, entry, showSetting));
		return groupOrder.flatMap((group) => [...others.filter((command) => command.group === group), ...(group === 'conversations' ? few : group === 'settings' ? settings : [])]);
	});
	const groups = $derived(groupOrder.map((group) => ({ group, items: results.filter((command) => command.group === group) })).filter((entry) => entry.items.length > 0));
	const empty = $derived(searchIn === 'all' ? i18n.t('palette.empty') : !term ? i18n.t('chat.listEmpty') : !answered && !found?.failed ? i18n.t('palette.searching') : i18n.t('chat.searchNone', { query: term }));
	const optionId = (index: number) => `${listId}-option-${index}`;
	// The arrow key caps of the footer.
	const arrowUp = String.fromCodePoint(0x2191);
	const arrowDown = String.fromCodePoint(0x2193);
	// The separator before a hint, as in the prototype.
	const middleDot = String.fromCodePoint(0xb7);

	// The mark follows the arrows and the pointer, and stays with them when a key is held down. A new search has other rows.
	let moves = $state(0);
	slidingMark(() => list, () => moves, '.pal-item[aria-selected="true"]', { reach: 1.2, items: () => results });
	function point(index: number) {
		if (index === selected) return;
		selected = index;
		moves += 1;
	}

	// A new search starts at the first result.
	$effect(() => {
		void query;
		void searchIn;
		selected = 0;
	});

	// Each opening starts clean. The way out still shows the last search.
	$effect.pre(() => {
		if (!open) return;
		now = Date.now();
		query = '';
		found = null;
	});

	// The chosen row stays in view while the arrows move it.
	$effect(() => {
		list?.querySelector(`#${CSS.escape(optionId(selected))}`)?.scrollIntoView({ block: 'nearest' });
	});

	function choose(command: Command | undefined) {
		if (!command) return;
		if (command.id === 'conversations.more') {
			command.run();
			input?.focus();
			return;
		}
		// The conversation gives the focus to its bar with the words, and the settings screen to the setting, so the window does
		// not give it back.
		leaves = Boolean(command.matches || command.leaves);
		open = false;
		command.run();
	}

	let leaves = false;
	function closeFocus(event: Event) {
		if (leaves) event.preventDefault();
		leaves = false;
	}

	function keydown(event: KeyboardEvent) {
		const last = results.length - 1;
		if (event.key === 'ArrowDown') point(Math.min(last, selected + 1));
		else if (event.key === 'ArrowUp') point(Math.max(0, selected - 1));
		else if (event.key === 'Home' && event.ctrlKey) point(0);
		else if (event.key === 'End' && event.ctrlKey) point(Math.max(0, last));
		else if (event.key === 'Enter' && !event.isComposing) choose(results[selected]);
		else return;
		event.preventDefault();
	}

	function indexOf(command: Command): number {
		return results.indexOf(command);
	}
</script>

{#snippet marked(text: string)}{#each highlight(text, term) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}

<Dialog.Root bind:open>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content
			onOpenAutoFocus={(event) => {
				event.preventDefault();
				input?.focus();
				query = early() || query;
			}}
			onCloseAutoFocus={closeFocus}
		>
			{#snippet child({ props })}
				<div class="overlay" data-state={props['data-state']} data-fades="cover" dir={scope.dir} lang={scope.locale}>
					<div {...props} class="palette" data-fades="drop" aria-label={i18n.t('palette.open')}>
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
								placeholder={i18n.t(searchIn === 'all' ? 'palette.placeholder' : 'palette.placeholderChats')}
								autocomplete="off"
								spellcheck="false"
								onkeydown={keydown}
							/>
							<Segmented
								size="sm"
								label={i18n.t('palette.where')}
								options={[
									{ value: 'all', label: i18n.t('palette.all') },
									{ value: 'conversations', label: i18n.t('palette.group.conversations') }
								]}
								bind:value={searchIn}
								onchange={() => input?.focus()}
							/>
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
											class={['pal-item', command.snippet && 'found']}
											role="option"
											id={optionId(index)}
											tabindex="-1"
											aria-selected={index === selected}
											onclick={() => choose(command)}
											onmousemove={() => point(index)}
										>
											<Icon name={command.icon} />
											{#if command.group === 'conversations' && term}
												<span class="what"><bdi>{@render marked(command.label)}</bdi>{#if command.snippet}<span class="snip" dir="auto">{#if command.file}<Icon name="clip" /><span class="sr-only">{i18n.t('palette.inFile')}</span>{/if}{@render marked(command.snippet)}</span>{/if}</span>
												{#if command.matches}<span class="in">{i18n.t('palette.inMessages', { count: command.matches })}</span>{/if}
											{:else}
												<bdi>{command.label}</bdi>
											{/if}
											{#if command.time}<span class="when">{whenLabel(command.time, now, i18n.locale, words)}</span>{/if}
											{#if command.hint}<span class="hint">{middleDot} {command.hint}</span>{/if}
											{#if command.keys}<kbd>{command.keys}</kbd>{/if}
										</div>
									{/each}
								</div>
							{/each}
						</div>
						{#if results.length === 0}<div class="pal-group pal-empty">{empty}</div>{/if}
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
	.overlay { position: fixed; inset: var(--title-h) 0 0; z-index: 80; background: var(--overlay); display: flex; justify-content: center; align-items: flex-start; padding-top: max(12px, calc(11vh - var(--title-h))); }
	.palette { width: 620px; max-width: calc(100vw - 48px); background: var(--float); color: var(--text); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); overflow: hidden; }
	.pal-input { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid var(--border); }
	.pal-input :global(svg.i) { color: var(--text-2); }
	.pal-input input { flex: 1; border: 0; outline: 0; background: transparent; font-size: 16px; }
	.pal-list { max-height: 400px; overflow: auto; scrollbar-gutter: stable; padding-block: 6px; padding-inline: 6px max(0px, 6px - var(--bar, 0px)); }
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
	.pal-group { font-size: 12px; font-weight: 600; color: var(--text-2); padding: 10px 10px 4px; }
	.pal-item { display: flex; align-items: center; gap: 10px; width: 100%; height: var(--h-l); padding-inline: 10px; border-radius: calc(var(--r-m) - 6px); font-size: 14px; text-align: start; cursor: pointer; }
	.pal-item :global(svg.i) { color: var(--text-2); width: 17px; height: 17px; }
	.pal-item .hint { color: var(--text-2); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
	.pal-item kbd { margin-inline-start: auto; }
	/* A conversation: the name and the time in one line, and under the name the text that was found. */
	.pal-item bdi { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.pal-item .what { flex: 1; min-width: 0; display: grid; gap: 2px; }
	.pal-item .in { flex: none; font-size: 12px; line-height: 1.7; color: var(--text-2); background: var(--surface-2); border-radius: var(--r-s); padding-inline: 7px; }
	.pal-item .snip :global(svg.i) { width: 13px; height: 13px; margin-inline-end: 4px; vertical-align: -2px; }
	.pal-item .when { margin-inline-start: auto; flex: none; font-size: 12px; color: var(--text-2); }
	.pal-item.found { height: auto; min-height: var(--h-l); padding-block: 8px; align-items: flex-start; }
	.pal-item .snip { font-size: 13px; line-height: 1.55; color: var(--text-2); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	mark { background: var(--accent-soft); color: var(--text); border-radius: 3px; padding-inline: 1px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent); }
	.pal-item[aria-selected='true'] { background: var(--accent-soft); }
	.pal-item[aria-selected='true'] :global(svg.i) { color: var(--accent); }
	.pal-foot { display: flex; gap: 14px; padding: 8px 14px; border-top: 1px solid var(--border); font-size: 12px; color: var(--text-2); }
</style>
