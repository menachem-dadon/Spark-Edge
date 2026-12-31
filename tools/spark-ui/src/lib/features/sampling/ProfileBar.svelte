<script lang="ts">
	import { tick } from 'svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import { ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import OptionRow from '$lib/design-system/components/OptionRow.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { pop } from '$lib/design-system/motion';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useSampling } from './sampling.svelte';
	import { modelProfile, NO_PROFILE, type ActiveProfile, type SamplingModel, type SamplingValues } from './values';

	// The sampling profile on top of its settings: which one it is, another one instead, and what was not saved yet.
	interface Props {
		// The model of the conversation, or of the page.
		model: SamplingModel | undefined;
		profile: ActiveProfile;
		changes: SamplingValues;
		// The changes that were not saved, and the name of a profile, have a bar there (FloatBar.svelte), so nothing here moves.
		bars: HTMLElement | null;
		// No model is loaded yet, and the conversation will have the profile of the one that comes.
		waiting?: boolean;
		// Another profile for the conversation, or the one of its model. Without it the bar is on the page of a model.
		onChoose?: (choice: string | undefined) => void;
		// A save starts. What it returns runs with the saved values when it ended, as the user may be somewhere else by then.
		// choice: the profile from now on, or an empty text for the one of the model.
		onSaving: () => (saved: SamplingValues, choice?: string) => void;
		// The changes go away.
		onClear: () => void;
		// Brings back changes that went away.
		onPut: (changes: SamplingValues) => void;
	}

	let { model, profile, changes, bars, waiting = false, onChoose, onSaving, onClear, onPut }: Props = $props();
	const store = useSampling();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();

	// The name of a new profile, or a new name for this one, is written here.
	let form = $state<'' | 'new' | 'save' | 'rename'>('');
	let name = $state('');
	let forModel = $state(false);
	let busy = $state(false);
	let nameBad = $state('');
	let field = $state<HTMLInputElement | null>(null);
	let picker = $state(false);
	let opener = $state<HTMLButtonElement | null>(null);

	const count = $derived(Object.keys(changes).length);
	const ofModel = $derived(modelProfile(model, model && store.models[model.id]));
	const title = $derived(waiting ? i18n.t('smp.byModel') : profile.kind === 'none' ? i18n.t('smp.none') : profile.name);
	const about = (shown: ActiveProfile): string => {
		if (shown.kind === 'none') return i18n.t('smp.noneHint');
		if (shown.kind === 'own') return i18n.t('smp.ownHint');
		if (!shown.maker) return i18n.t('smp.modelOwnHint');
		return i18n.t(shown.record ? 'smp.makerChanged' : `smp.maker.${shown.maker.source}`);
	};
	const under = $derived(waiting ? i18n.t('smp.byModelHint') : about(profile));
	// The menu has what this profile can do. The values of a maker cannot be deleted, only brought back.
	const canRename = $derived(profile.kind === 'own' || (profile.kind === 'model' && profile.record?.own === true));
	const canRestore = $derived(profile.kind === 'model' && profile.record !== null && Boolean(model?.sampling));
	const canDelete = $derived(profile.kind === 'own' || (profile.kind === 'model' && profile.record?.own === true && !model?.sampling));

	$effect(() => {
		void profile.id;
		void profile.kind;
		void model?.id;
		form = '';
	});

	const toBars = (node: HTMLElement) => bars?.append(node);

	const fail = (reason: unknown) => toast.show(errorText(describeError(reason, i18n.locale)), { tone: 'error' });

	async function attempt(run: () => Promise<void>): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await run();
		} catch (reason) {
			if (form && reason instanceof ApiError && reason.status === 422) nameBad = i18n.t('smp.taken');
			else fail(reason);
		} finally {
			busy = false;
		}
	}

	async function ask(kind: 'new' | 'save' | 'rename') {
		picker = false;
		form = kind;
		nameBad = '';
		// On the page of a model the profile is always for that model.
		name = kind === 'rename' ? profile.name : kind === 'save' && !onChoose ? (model?.display_name ?? '') : '';
		forModel = kind === 'save' && model !== undefined && (!onChoose || ofModel === null);
		await tick();
		field?.focus();
		field?.select();
	}

	function closeForm() {
		form = '';
		void tick().then(() => (opener ?? document.getElementById(`${uid}-title`))?.focus());
	}

	const write = () =>
		attempt(async () => {
			const kind = form;
			const wanted = name.trim();
			if (!wanted) return;
			const forAll = kind === 'save' && forModel && model !== undefined;
			if (!forAll && store.taken(wanted, kind === 'rename' && profile.id ? profile.id : '') && !(kind === 'rename' && profile.kind === 'model')) {
				nameBad = i18n.t('smp.taken');
				return;
			}
			const values = $state.snapshot(changes) as SamplingValues;
			const done = onSaving();
			if (kind === 'rename') {
				await (profile.id ? store.change(profile.id, { name: wanted }) : store.renameModel(model!.id, wanted));
			} else if (forAll) {
				await store.makeModel(model!.id, wanted, values);
				done(values, '');
			} else {
				const made = await store.create(wanted, kind === 'save' ? values : {});
				if (kind === 'save') done(values, made.id);
				else onChoose?.(made.id);
			}
			closeForm();
			toast.say(i18n.t('smp.saved', { name: wanted }));
		});

	const save = () =>
		attempt(async () => {
			const values = $state.snapshot(changes) as SamplingValues;
			const done = onSaving();
			const name = profile.name;
			if (profile.kind === 'own') await store.change(profile.id!, { values });
			else if (model) await store.changeModel(model, values);
			done(values);
			toast.say(i18n.t('smp.saved', { name }));
		});

	const restoreMaker = () =>
		attempt(async () => {
			const { id, display_name } = model!;
			const record = $state.snapshot(profile.record)!;
			await store.clearModel(id);
			toast.show(i18n.t('smp.restored', { model: display_name }), { undo: () => void store.restoreModel(id, record as typeof profile.record & object).catch(fail) });
		});

	const remove = () =>
		attempt(async () => {
			if (profile.kind === 'own') {
				const old = store.profiles.find((item) => item.id === profile.id);
				if (!old) return;
				const kept = $state.snapshot(old) as typeof old;
				await store.remove(kept.id);
				toast.show(i18n.t('smp.deleted', { name: kept.name }), { undo: () => void store.restore(kept).catch(fail) });
			} else {
				const id = model!.id;
				const { name } = profile;
				const record = $state.snapshot(profile.record)!;
				await store.clearModel(id);
				toast.show(i18n.t('smp.deletedModel', { name }), { undo: () => void store.restoreModel(id, record as typeof profile.record & object).catch(fail) });
			}
		});

	function drop() {
		const lost = $state.snapshot(changes) as SamplingValues;
		onClear();
		toast.show(i18n.t('smp.dropped'), { undo: () => onPut(lost) });
	}

	function choose(choice: string | undefined) {
		picker = false;
		onChoose?.(choice);
	}
</script>

{#snippet option(selected: boolean, shown: ActiveProfile, text: string, choice: string | undefined)}
	<OptionRow {selected} title={text} data-profile={choice ?? 'model'} onclick={() => choose(choice)}>
		{#snippet lead()}<Icon name={shown.kind === 'model' ? 'hex' : shown.kind === 'own' ? 'star' : 'gauge'} />{/snippet}
		{#snippet detail()}<span class="about">{about(shown)}</span>{/snippet}
		{#snippet end()}{#if selected}<Icon name="check" />{/if}{/snippet}
	</OptionRow>
{/snippet}

<div class="bar" data-profile-bar={profile.kind}>
	<div class="line">
		{#if onChoose}
			<Popover label={i18n.t('smp.pick')} align="start" width={300} bind:open={picker}>
				{#snippet trigger({ props })}
					<button {...props} bind:this={opener} type="button" class="pick" aria-label={i18n.t('smp.pickNow', { name: title })}>
						<span class="text"><bdi class="title">{title}</bdi><span class="about">{under}</span></span><Icon name="down" />
					</button>
				{/snippet}
				{#if ofModel}{@render option(profile.kind === 'model', ofModel, ofModel.name, undefined)}{:else if !model}
					<OptionRow selected={waiting} title={i18n.t('smp.byModel')} data-profile="model" onclick={() => choose(undefined)}>
						{#snippet lead()}<Icon name="hex" />{/snippet}
						{#snippet detail()}<span class="about">{i18n.t('smp.byModelHint')}</span>{/snippet}
						{#snippet end()}{#if waiting}<Icon name="check" />{/if}{/snippet}
					</OptionRow>
				{/if}
				{@render option(profile.kind === 'none' && !waiting, { ...profile, kind: 'none' }, i18n.t('smp.none'), NO_PROFILE)}
				{#each store.profiles as item (item.id)}
					{@render option(profile.id === item.id, { kind: 'own', id: item.id, name: item.name, values: item.values, maker: null, record: null }, item.name, item.id)}
				{/each}
				{#snippet footer()}<Button size="sm" variant="ghost" icon="plus" onclick={() => void ask('new')}>{i18n.t('smp.new')}</Button>{/snippet}
			</Popover>
		{:else}
			<div class="text" id="{uid}-title" tabindex="-1"><bdi class="title">{title}</bdi><span class="about">{under}</span></div>
		{/if}
		{#if canRename || canRestore || canDelete}
			<Menu label={i18n.t('smp.more', { name: title })}>
				{#snippet trigger({ props })}<IconButton {...props} size="sm" icon="dots" label={i18n.t('smp.more', { name: title })} />{/snippet}
				{#if canRename}<MenuItem icon="edit" onSelect={() => void ask('rename')}>{i18n.t('smp.rename')}</MenuItem>{/if}
				{#if canRestore}<MenuItem icon="undo" onSelect={() => void restoreMaker()}>{i18n.t('smp.restore')}</MenuItem>{/if}
				{#if canDelete}<MenuItem icon="trash" danger onSelect={() => void remove()}>{i18n.t('smp.delete')}</MenuItem>{/if}
			</Menu>
		{/if}
	</div>

	{#if form}
		<form class="banner form" {@attach toBars} in:pop out:pop onsubmit={(event) => (event.preventDefault(), void write())}>
			<label for="{uid}-name">{i18n.t('smp.name')}</label>
			<TextField id="{uid}-name" dir="auto" maxlength={100} placeholder={i18n.t('smp.nameHint')} aria-invalid={nameBad !== ''} aria-describedby={nameBad ? `${uid}-bad` : undefined} bind:ref={field} bind:value={name} oninput={() => (nameBad = '')}
				onkeydown={(event) => {
					if (event.key !== 'Escape') return;
					// Only the form closes, and not the panel that it is in.
					event.preventDefault();
					event.stopPropagation();
					closeForm();
				}} />
			{#if nameBad}<p class="bad" id="{uid}-bad" role="alert">{nameBad}</p>{/if}
			{#if form === 'save' && model && onChoose}
				<label class="check"><input type="checkbox" bind:checked={forModel} /><span>{i18n.t('smp.forModel')}<small>{i18n.t('smp.forModelHint', { model: model.display_name })}</small></span></label>
			{/if}
			<div class="actions">
				<Button size="sm" variant="primary" type="submit" disabled={busy || !name.trim()}>{i18n.t(form === 'new' ? 'smp.create' : 'smp.save')}</Button>
				<Button size="sm" variant="ghost" onclick={closeForm}>{i18n.t('common.cancel')}</Button>
			</div>
		</form>
	{:else if count}
		<div class="banner unsaved" role="status" {@attach toBars} in:pop out:pop>
			<span>{i18n.t('smp.unsaved', { count })}</span>
			<div class="actions">
				{#if profile.kind === 'none'}
					<Button size="sm" variant="primary" disabled={busy} onclick={() => void ask('save')}>{i18n.t('smp.saveAs')}</Button>
				{:else}
					<Button size="sm" variant="primary" disabled={busy} onclick={() => void save()}>{i18n.t('smp.save')}</Button>
				{/if}
				<Button size="sm" variant="ghost" disabled={busy} onclick={drop}>{i18n.t('smp.drop')}</Button>
			</div>
		</div>
	{/if}
</div>

<style>
	.bar { display: grid; gap: 10px; }
	.line { display: flex; align-items: center; gap: 6px; }
	.pick { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 12px; border: 1px solid var(--control-border); border-radius: var(--r-control); background: var(--surface); text-align: start; transition: border-color var(--m-fast); }
	.pick:hover { border-color: var(--accent); }
	.pick > :global(svg.i) { flex: none; width: 15px; height: 15px; color: var(--text-2); }
	.text { flex: 1; display: grid; min-width: 0; outline: none; }
	.title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; text-align: start; }
	.about { font-size: 12px; line-height: 1.5; color: var(--text-2); }
	.unsaved, .form { font-size: 13px; }
	.unsaved > span { flex: 1; font-weight: 600; white-space: nowrap; }
	.form { display: grid; }
	.form label:not(.check) { font-weight: 600; }
	.check { display: flex; align-items: flex-start; gap: 8px; }
	.check input { flex: none; width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--accent); }
	.check span { display: grid; }
	.check small { font-size: 12px; color: var(--text-2); }
	.actions { display: flex; flex-wrap: wrap; gap: 6px; }
	.bad { margin: 0; font-size: 12px; color: var(--danger); }
</style>
