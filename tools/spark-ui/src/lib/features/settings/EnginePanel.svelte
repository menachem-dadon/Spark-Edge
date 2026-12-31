<script lang="ts">
	import { api, ApiError } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { EnginePackage, EnginesState, Hardware } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { cpuDetail, driveLine, driveSpeed, engineDescription, engineFit, engineName, engineVersion, gpuLine, memoryLine, osLine } from './hardware';
	import { saveApplication } from './save';

	// Settings > Engine and hardware: what Spark Edge found in the computer (15.8), the engines (8.6 to 8.8) and the performance (15.9).
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const toast = useToast();
	const GIB = 1024;

	let hardware = $state<Hardware | null>(null);
	let hardwareError = $state('');
	const hardwareWait = waits(() => !hardware && !hardwareError);
	let engines = $state<EnginesState | null>(null);
	const enginesWait = waits(() => !engines);
	let measuring = $state(false);
	let checking = $state(false);
	// The engine that downloads or starts now, "builtin" for the built-in one.
	let working = $state('');
	let version = $state('');

	const app = $derived(live.application);
	const icons: Record<string, IconName> = { cpu: 'cpu', vulkan: 'layers', cuda: 'bolt', hip: 'bolt', sycl: 'bolt' };
	const installedIds = $derived(new Set(engines?.installed.map((engine) => engine.id) ?? []));
	// The newest engine of each kind on GitHub that is not installed yet. GitHub lists the newest release first.
	const offered = $derived.by(() => {
		const seen = new Set<string>();
		const result: EnginePackage[] = [];
		for (const engine of engines?.available ?? []) {
			if (seen.has(engine.backend)) continue;
			seen.add(engine.backend);
			if (!installedIds.has(engine.id)) result.push(engine);
		}
		return result;
	});
	const bundledName = $derived(engineName('cpu', engines?.bundled.variant ?? ''));
	// What the engine is for, and what it gives on this computer or why it does not fit.
	const about = (engine: EnginePackage) => [engineDescription(engine, i18n.t), engineFit(engine, hardware, i18n.t)].filter(Boolean).join(' ');
	const nameOf = (id: string) => (id ? `${engineName(id.slice(0, id.indexOf('-')))} ${engineVersion(id)}` : bundledName);
	const defaultOptions = $derived([
		{ value: 'auto', label: i18n.t('engine.auto', { name: nameOf(engines?.automatic ?? '') }) },
		{ value: '', label: i18n.t('engine.builtin') },
		...(engines?.installed ?? []).filter((engine) => engine.fits).map((engine) => ({ value: engine.id, label: nameOf(engine.id) }))
	]);
	const defaultValue = $derived(engines?.choice === 'auto' ? 'auto' : (engines?.active ?? ''));
	// Every version this computer can run: the built-in one, the installed ones and, after a check, the ones on GitHub.
	const versions = $derived.by(() => {
		if (!engines) return [];
		const ids = [...engines.installed.map((engine) => engine.id), ...(engines.available ?? []).filter((engine) => engine.fits).map((engine) => engine.id)];
		// Short names, as in the approved design, so the row stays two lines: the variant is in the title of the built-in engine.
		const rows = [{ value: '', label: `${engineName('cpu')} ${engines.bundled.commit.slice(0, 9)} ${i18n.t(engines.active === '' ? 'engine.inUse' : 'engine.builtinTag')}` }];
		for (const id of new Set(ids)) {
			const tag = id === engines.active ? 'engine.inUse' : installedIds.has(id) ? 'engine.installedTag' : 'engine.availableTag';
			rows.push({ value: id, label: `${nameOf(id)} ${i18n.t(tag)}` });
		}
		return rows;
	});
	$effect(() => {
		if (engines && !versions.some((row) => row.value === version)) version = engines.active;
	});

	function failure(reason: unknown): string {
		return errorText(describeError(reason, i18n.locale));
	}

	async function loadHardware() {
		try {
			hardware = await api.getMachine();
			hardwareError = '';
		} catch (reason) {
			hardwareError = failure(reason);
		}
	}

	async function loadEngines(check = false) {
		try {
			engines = await api.getEngines(check);
			return true;
		} catch (reason) {
			if (check) toast.show(i18n.t('engine.checkFailed', { error: failure(reason) }), { tone: 'error' });
			return false;
		}
	}

	$effect(() => {
		void loadHardware();
		void loadEngines();
	});

	async function measure() {
		if (measuring) return;
		measuring = true;
		const before = hardware?.drive.speed?.bytes_per_second ?? 0;
		try {
			hardware = await api.measureDrive();
			const after = hardware.drive.speed?.bytes_per_second ?? 0;
			const speed = driveSpeed(i18n.locale, after);
			if (!before) toast.say(i18n.t('engine.measured', { speed }));
			else if (Math.abs(after - before) / before < 0.1) toast.show(i18n.t('engine.measuredSame', { speed }));
			else toast.say(i18n.t('engine.measuredChanged', { speed, before: driveSpeed(i18n.locale, before) }));
		} catch (reason) {
			toast.show(i18n.t('engine.measureFailed', { error: failure(reason) }), { tone: 'error' });
		} finally {
			measuring = false;
		}
	}

	async function check() {
		if (checking) return;
		checking = true;
		const known = new Set((engines?.available ?? []).map((engine) => engine.id));
		if (await loadEngines(true)) {
			const fresh = (engines?.available ?? []).filter((engine) => !known.has(engine.id) && !installedIds.has(engine.id) && engine.fits);
			toast.show(known.size && fresh.length ? i18n.t('engine.checkNew', { count: fresh.length }) : i18n.t('engine.checkDone'));
		}
		checking = false;
	}

	async function download(engine: EnginePackage): Promise<boolean> {
		working = engine.id;
		try {
			await api.downloadEngine(engine.id);
			await loadEngines();
			return true;
		} catch (reason) {
			toast.show(i18n.t('engine.downloadFailed', { error: failure(reason) }), { tone: 'error' });
			return false;
		} finally {
			working = '';
		}
	}

	async function downloadOnly(engine: EnginePackage) {
		if (await download(engine)) toast.show(i18n.t('engine.downloaded', { name: engineName(engine.backend) }));
	}

	// Starts an engine: the model server restarts with it, and goes back to the engine that worked if it does not start.
	async function apply(id: string) {
		if (working) return;
		working = id || 'builtin';
		try {
			const result = await api.applyEngine(id);
			toast.say(i18n.t('engine.applied', { name: nameOf(result.active) }));
		} catch (reason) {
			if (reason instanceof ApiError && reason.code === 'engine-rolled-back') toast.show(i18n.t('engine.rolledBack', { error: reason.message }), { tone: 'error' });
			else if (reason instanceof ApiError && reason.code === 'requests-active') toast.show(i18n.t('engine.requestsActive'), { tone: 'error' });
			else toast.show(i18n.t('engine.applyFailed', { error: failure(reason) }), { tone: 'error' });
		} finally {
			working = '';
			await loadEngines();
			await loadHardware();
		}
	}

	async function installVersion() {
		const id = version;
		if (id && !installedIds.has(id)) {
			const engine = engines?.available?.find((item) => item.id === id);
			if (!engine || !(await download(engine))) return;
		}
		await apply(id);
	}

	const autoReserve = $derived(formatNumber(i18n.locale, (app?.memory_reserve_auto_mib ?? 0) / GIB));
	// The same values as a new installation (default_application in tools/sparkmoe/sparkmoe.cpp).
	const usual = { process_priority: 'high' as const, memory_reserve_mib: 0, engine: 'auto' };
	type Values = { process_priority: 'normal' | 'high'; memory_reserve_mib: number; engine: string };
	const marks = useRowMarks<Values>(
		() => app && engines && { process_priority: app.process_priority, memory_reserve_mib: app.memory_reserve_mib, engine: defaultValue },
		() => usual,
		({ engine, ...patch }) => (engine ? apply(engine) : save(patch))
	);

	async function save(patch: Parameters<typeof saveApplication>[1]) {
		try {
			await saveApplication(live, patch);
			marks.saved(patch as Partial<Values>);
		} catch (reason) {
			marks.failed(patch as Partial<Values>, i18n.t('settings.saveFailed', { error: failure(reason) }));
		}
	}
</script>

<div class="spanel-inner" data-panel="engine">
	<header class="spanel-head">
		<h2>{i18n.t('settings.engine')}</h2>
	</header>

	<div class="card hw" data-hardware>
		<h3>{i18n.t('engine.hardware')}<span class="end"><Button size="sm" icon="gauge" disabled={measuring || !hardware} onclick={() => void measure()}>{measuring ? i18n.t('engine.measuring') : i18n.t('engine.measure')}</Button></span></h3>
		{#if hardware && hardwareWait.stage !== 'shape'}
			<div class="kv">
				<div><span class="k">{i18n.t('hw.cpu')}</span><span><bdi>{hardware.cpu.name}</bdi> · {cpuDetail(hardware, i18n.t)}</span></div>
				<div><span class="k">{i18n.t('hw.ram')}</span><span>{memoryLine(hardware, i18n.t, i18n.locale)}</span></div>
				<div><span class="k">{i18n.t('hw.drive')}</span><span>{driveLine(hardware, i18n.t, i18n.locale)}</span></div>
				<div><span class="k">{i18n.t('hw.gpuTitle')}</span><span>{gpuLine(hardware, i18n.t, i18n.locale)}</span></div>
				<div><span class="k">{i18n.t('hw.os')}</span><span><bdi>{osLine(hardware)}</bdi></span></div>
			</div>
		{:else}
			{#if hardwareError}<p class="muted">{i18n.t('engine.hardwareFailed', { error: hardwareError })}</p>{:else}<Waiting text={i18n.t('engine.hardwareLoading')} shape={hardwareWait.stage === 'shape'} count={5} />{/if}
		{/if}
	</div>

	<SettingGroup title={i18n.t('engine.engines')}>
		{#snippet end()}<Button size="sm" icon="refresh" disabled={checking || !engines} onclick={() => void check()}>{checking ? i18n.t('engine.checking') : i18n.t('engine.check')}</Button>{/snippet}
		{#if engines}
			<SettingRow icon="cpu" title={bundledName} description={i18n.t('engine.builtinDesc', { version: engines.bundled.commit.slice(0, 9) })}>
				{#snippet titleExtra()}{#if engines?.active === ''}<span class="pill pill-live"><span class="d"></span>{i18n.t('engine.active')}</span>{/if}{/snippet}
				{#snippet control({ titleId })}
					{#if engines?.active !== ''}<Button size="sm" aria-describedby={titleId} disabled={working !== ''} onclick={() => void apply('')}>{working === 'builtin' ? i18n.t('engine.starting') : i18n.t('engine.activate')}</Button>{/if}
				{/snippet}
			</SettingRow>
			{#each engines.installed as engine (engine.id)}
				<SettingRow icon={icons[engine.backend] ?? 'cpu'} title={engineName(engine.backend)} description={i18n.t('engine.installedDesc', { text: about(engine), version: engineVersion(engine.id) })}>
					{#snippet titleExtra()}{#if engines?.active === engine.id}<span class="pill pill-live"><span class="d"></span>{i18n.t('engine.active')}</span>{/if}{/snippet}
					{#snippet control({ titleId })}
						{#if engines?.active === engine.id}
							<span></span>
						{:else if engine.fits}
							<Button size="sm" aria-describedby={titleId} disabled={working !== ''} onclick={() => void apply(engine.id)}>{working === engine.id ? i18n.t('engine.starting') : i18n.t('engine.activate')}</Button>
						{:else}
							<span class="pill pill-off">{i18n.t('engine.noFit')}</span>
						{/if}
					{/snippet}
				</SettingRow>
			{/each}
			{#each offered as engine (engine.id)}
				<SettingRow icon={icons[engine.backend] ?? 'cpu'} title={engineName(engine.backend)} description={engine.fits ? i18n.t('engine.offeredDesc', { text: about(engine), size: formatBytes(i18n.locale, engine.bytes ?? 0) }) : about(engine)}>
					{#snippet control({ titleId })}
						{#if engine.fits}
							<Button size="sm" icon="download" aria-describedby={titleId} disabled={working !== ''} onclick={() => void downloadOnly(engine)}>{working === engine.id ? i18n.t('engine.downloading') : i18n.t('engine.download')}</Button>
						{:else}
							<span class="pill pill-off">{i18n.t('engine.noFit')}</span>
						{/if}
					{/snippet}
				</SettingRow>
			{/each}
			<SettingRow icon="cpu" min="advanced" title={i18n.t('engine.default')} {...explain('engine.defaultDesc')} {...marks.row('engine')}>
				{#snippet control(ids)}
					<Select options={defaultOptions} value={defaultValue} disabled={working !== ''} aria-labelledby={ids.titleId} aria-describedby={ids.descId} onchange={(value) => void apply(value)} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="download" min="developer" title={i18n.t('engine.version')} {...explain('engine.versionDesc')}>
				{#snippet control(ids)}
					<Select options={versions} bind:value={version} aria-labelledby={ids.titleId} aria-describedby={ids.descId} />
					<Button size="sm" disabled={working !== '' || version === engines?.active} onclick={() => void installVersion()}>{i18n.t('engine.install')}</Button>
				{/snippet}
			</SettingRow>
		{:else}
			<div class="loading"><Waiting text={i18n.t('engine.enginesLoading')} shape={enginesWait.stage === 'shape'} count={3} /></div>
		{/if}
	</SettingGroup>

	<SettingGroup title={i18n.t('engine.performance')} min="advanced">
		<SettingRow icon="gauge" title={i18n.t('engine.priority')} {...explain('engine.priorityDesc')} {...marks.row('process_priority')}>
			{#snippet control(ids)}
				<Select
					options={[
						{ value: 'normal', label: i18n.t('engine.priorityNormal') },
						{ value: 'high', label: i18n.t('engine.priorityHigh') }
					]}
					value={app?.process_priority ?? 'normal'}
					disabled={!app}
					aria-labelledby={ids.titleId}
					aria-describedby={ids.descId}
					onchange={(value) => void save({ process_priority: value })}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="cpu" title={i18n.t('engine.reserve')} {...explain('engine.reserveDesc', { auto: autoReserve })} {...marks.row('memory_reserve_mib')}>
			{#snippet control(ids)}
				<NumberInput
					decimal
					value={(app?.memory_reserve_mib ?? 0) / GIB}
					auto={0}
					autoText={i18n.t('engine.reserveAuto', { auto: autoReserve })}
					wide
					min={0.5}
					max={256}
					labelledby={ids.titleId}
					describedby={ids.descId}
					disabled={!app}
					onCommit={(value) => void save({ memory_reserve_mib: Math.round(value * GIB) })}
				/>
				<span class="muted">{i18n.t('storage.gb')}</span>
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.hw { margin-top: 20px; }
	.hw h3 .end { margin-inline-start: auto; }
	.loading { margin: 14px 18px; font-size: 13px; }
</style>
