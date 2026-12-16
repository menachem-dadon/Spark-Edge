<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { Catalog, Hardware } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Steps from '$lib/design-system/components/Steps.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { recommendedFile, sizeFit, type Fit } from '$lib/features/models/model-info';
	import { bestIsa, driveGrade, driveKind, driveSpeed } from '$lib/features/settings/hardware';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatBytes, formatRate } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { defaultPick, driveRead, pickSpeed, picksFor, type ModelPick, type PickTier } from './picks';

	// The first-run wizard (12.7): what the computer can do, a model that fits it, and its download. It opens by itself
	// when the library is empty and it never ran, and again from Settings > General or the command palette.
	const shell = useShell();
	const live = useLive();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const MIB = 1024 ** 2;

	let step = $state(0);
	let hardware = $state<Hardware | null>(null);
	let scanError = $state('');
	let measuring = $state(false);
	let measureFailed = $state(false);
	let chosen = $state<PickTier>('balanced');
	let catalogs = $state<Record<string, Catalog | null>>({});
	let jobId = $state('');
	let starting = $state(false);
	let downloadError = $state('');
	let ready = $state<{ kind: 'download'; name: string } | { kind: 'folder'; count: number }>({ kind: 'folder', count: 0 });
	let nextButton = $state<HTMLButtonElement | null>(null);

	const stepNames = $derived([i18n.t('ob.step1'), i18n.t('ob.step2'), i18n.t('ob.step3'), i18n.t('ob.step4'), i18n.t('ob.step5')]);
	const total = $derived(hardware ? hardware.memory.total_mib * MIB : (live.metrics?.memory?.total_bytes ?? 0));
	const picks = $derived(picksFor(total));
	const pick = $derived(picks.find((item) => item.tier === chosen) ?? picks[1]!);
	const job = $derived(jobId ? live.downloads?.jobs.find((item) => item.id === jobId) : undefined);
	const progress = $derived(job && job.total_bytes > 0 ? Math.min(1, job.downloaded_bytes / job.total_bytes) : 0);
	const tierLabel: Record<PickTier, MessageKey> = { fast: 'ob.fast', balanced: 'ob.balanced', smart: 'ob.smart' };
	const fitText: Record<Fit, MessageKey> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };
	const fitIcon: Record<Fit, IconName> = { ok: 'check', tight: 'alert', ssd: 'bolt', slow: 'alert' };

	// Each opening starts again from the welcome step.
	$effect(() => {
		if (!shell.onboardingOpen) return;
		untrack(() => {
			step = 0;
			jobId = '';
			downloadError = '';
		});
	});

	// The download ends: the last step. A failed download says why, and the user can try again or go back.
	$effect(() => {
		if (step !== 3 || !job) return;
		if (job.status === 'completed') {
			ready = { kind: 'download', name: pick.name };
			step = 4;
		} else if (job.status === 'failed') {
			downloadError = job.error || i18n.t('ob.downloadFailedPlain');
		}
	});

	function failure(reason: unknown): string {
		return errorText(describeError(reason, i18n.locale));
	}

	async function scan() {
		scanError = '';
		measureFailed = false;
		try {
			hardware = await api.getMachine();
		} catch (reason) {
			scanError = failure(reason);
			return;
		}
		chosen = defaultPick(picksFor(total), total);
		void loadCatalogs();
		if (hardware.drive.speed) return;
		measuring = true;
		try {
			hardware = await api.measureDrive();
		} catch {
			measureFailed = true;
		} finally {
			measuring = false;
		}
	}

	// The real file sizes, from Hugging Face. Without an answer, the estimate stays.
	async function loadCatalogs() {
		await Promise.allSettled(
			picks.map(async (item) => {
				if (item.repo in catalogs) return;
				try {
					catalogs[item.repo] = await api.getCatalog(item.repo);
				} catch {
					catalogs[item.repo] = null;
				}
			})
		);
	}

	function fileOf(item: ModelPick) {
		const catalog = catalogs[item.repo];
		return catalog ? recommendedFile(catalog.files, item.moe, total) : undefined;
	}

	function fitOf(item: ModelPick): Fit {
		return sizeFit(fileOf(item)?.size_bytes ?? item.bytes, item.moe, total);
	}

	function sizeOf(item: ModelPick): string {
		const file = fileOf(item);
		return file ? formatBytes(i18n.locale, file.size_bytes) : i18n.t('ob.about', { size: formatBytes(i18n.locale, item.bytes) });
	}

	function speedOf(item: ModelPick): string {
		const tokens = pickSpeed(item, fileOf(item)?.size_bytes ?? item.bytes, total, driveRead(hardware));
		return tokens < 1 ? i18n.t('ob.speedSlow') : i18n.t('ob.speed', { count: Math.round(tokens) });
	}

	function describe(item: ModelPick): string {
		if (item.tier === 'fast') return i18n.t('ob.fastDesc');
		if (item.tier === 'balanced') return i18n.t(item.vision ? 'ob.balancedVision' : 'ob.balancedDesc');
		return i18n.t(fitOf(item) === 'ssd' ? 'ob.smartSsd' : 'ob.smartDesc');
	}

	async function startDownload() {
		if (starting) return;
		starting = true;
		downloadError = '';
		try {
			const catalog = catalogs[pick.repo] ?? (catalogs[pick.repo] = await api.getCatalog(pick.repo));
			const file = recommendedFile(catalog.files, pick.moe, total);
			if (!file) throw new Error(i18n.t('ob.noFile'));
			// A model that reads images downloads with its projector (mmproj).
			const projector = pick.vision ? (catalog.projectors.find((item) => /f16/i.test(item.name)) ?? catalog.projectors[0]) : undefined;
			const before = new Set((live.downloads?.jobs ?? []).map((item) => item.id));
			const state = await api.addDownload(file.url, projector ? [projector.url] : []);
			live.apply('downloads', state);
			jobId = (state.jobs.find((item) => !before.has(item.id)) ?? state.jobs.find((item) => item.filename === file.name))?.id ?? '';
		} catch (reason) {
			downloadError = failure(reason);
		} finally {
			starting = false;
		}
	}

	function go(next: number) {
		step = next;
		if (next === 1) void scan();
		if (next === 3) void startDownload();
	}

	function next() {
		if (step === 3) {
			void close('done');
			toast.show(i18n.t('ob.background'));
			return;
		}
		go(step + 1);
	}

	// The wizard is done or skipped: it does not open by itself again.
	async function close(result: 'done' | 'skipped', href = '') {
		shell.onboardingOpen = false;
		if (href) void goto(href);
		try {
			live.apply('ui', await api.setUiPreferences({ onboarding: result }));
		} catch {
			// The wizard may open once more at the next start. Nothing else depends on the flag.
		}
	}

	async function addFolder() {
		try {
			const folder = await api.browseFolder();
			if (folder.cancelled || !folder.path) return;
			const result = await api.addModelFolder(folder.path);
			live.apply('library', await api.getLibrary());
			if (result.models === 0) {
				toast.show(i18n.t('ob.folderEmpty'), { tone: 'error' });
				return;
			}
			ready = { kind: 'folder', count: result.models };
			step = 4;
		} catch (reason) {
			toast.show(failure(reason), { tone: 'error' });
		}
	}

	const nextLabel = $derived(step === 0 ? i18n.t('ob.start') : step === 2 ? i18n.t('ob.download') : step === 3 ? i18n.t('ob.continueBackground') : i18n.t('common.next'));
	const memoryText = $derived.by(() => {
		const gb = total / 1024 ** 3;
		return i18n.t(gb >= 32 ? 'ob.memoryLarge' : gb >= 16 ? 'ob.memoryMedium' : gb >= 8 ? 'ob.memorySmall' : 'ob.memoryTiny');
	});
	const eta = $derived.by(() => {
		if (!job) return '';
		if (job.status === 'verifying') return i18n.t('ob.verifying');
		if (job.status === 'queued') return i18n.t('ob.queued');
		const rate = job.bytes_per_second ?? 0;
		if (rate <= 0 || job.total_bytes <= 0) return '';
		return i18n.t('ob.eta', { count: Math.max(1, Math.ceil((job.total_bytes - job.downloaded_bytes) / rate / 60)) });
	});
</script>

{#snippet fitLabel(fit: Fit, text: string)}
	<span class={['fit-label', fitClass[fit]]}><Icon name={fitIcon[fit]} />{text}</span>
{/snippet}

<Dialog.Root bind:open={shell.onboardingOpen} onOpenChange={(open) => !open && void close(step === 3 ? 'done' : 'skipped')}>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content
			interactOutsideBehavior="ignore"
			onOpenAutoFocus={(event) => {
				event.preventDefault();
				nextButton?.focus();
			}}
		>
			{#snippet child({ props })}
				<div class="onboard" dir={scope.dir} lang={scope.locale}>
					<div {...props} class="ob-card" data-onboarding data-step={step + 1}>
						<Dialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps} class="sr-only">{i18n.t('ob.title')}</h2>{/snippet}</Dialog.Title>
						<div class="ob-top">
							<span class="logo-mark" aria-hidden="true"><Hive rings={1} size={3.1} gap={0.55} lit="all" width={18} height={18} logo /></span>
							<Steps steps={stepNames} current={step} label={i18n.t('ob.steps')} />
							{#if step < 4}<Button size="sm" variant="ghost" onclick={() => void close(step === 3 ? 'done' : 'skipped')}>{i18n.t('ob.skip')}</Button>{/if}
						</div>
						<div class="ob-body">
							{#if step === 0}
								<div class="ob-hero">
									<Hive rings={2} size={16} gap={3} lit="ambient" width={210} height={184} />
									<h2>{i18n.t('ob.welcome')}<span class="spark-text">Spark Edge</span></h2>
									<p class="lead">{i18n.t('ob.welcomeLead')}</p>
								</div>
							{:else if step === 1}
								<div>
									<h2>{i18n.t('ob.scanTitle')}</h2>
									<p class="lead">{i18n.t('ob.scanLead')}</p>
									{#if scanError}
										<div class="callout err"><Icon name="alert" /><div class="grow">{i18n.t('ob.scanFailed', { error: scanError })}</div></div>
									{:else}
										<ul class="hw-list" data-hw>
											<li class={[hardware && 'done']}>
												<span class="srow-icon"><Icon name="cpu" /></span>
												<div>
													<div class="hv">{i18n.t('ob.cpu')}<bdi>{hardware?.cpu.name ?? ''}</bdi></div>
													<div class="muted">{hardware ? i18n.t(bestIsa(hardware) ? 'ob.cpuIsa' : 'ob.cpuPlain', { count: hardware.cpu.cores || hardware.cpu.threads, isa: bestIsa(hardware) }) : ''}</div>
												</div>
												{#if hardware}{@render fitLabel(bestIsa(hardware) === 'AVX' || !bestIsa(hardware) ? 'tight' : 'ok', i18n.t(bestIsa(hardware) === 'AVX' || !bestIsa(hardware) ? 'ob.slower' : 'ob.fits'))}{/if}
											</li>
											<li class={[hardware && 'done']}>
												<span class="srow-icon"><Icon name="layers" /></span>
												<div>
													<div class="hv">{i18n.t('ob.memory', { size: hardware ? formatBytes(i18n.locale, total) : '' })}</div>
													<div class="muted">{hardware ? memoryText : ''}</div>
												</div>
												{#if hardware}{@render fitLabel(total >= 8 * 1024 ** 3 ? 'ok' : 'tight', i18n.t(total >= 8 * 1024 ** 3 ? 'ob.fits' : 'ob.tight'))}{/if}
											</li>
											<li class={[hardware && !measuring && 'done']}>
												<span class="srow-icon"><Icon name="drive" /></span>
												<div>
													<div class="hv">{hardware ? i18n.t(hardware.drive.speed ? 'ob.driveSpeed' : 'ob.drive', { kind: driveKind(hardware, i18n.t), speed: hardware.drive.speed ? driveSpeed(i18n.locale, hardware.drive.speed.bytes_per_second) : '' }) : i18n.t('ob.drive', { kind: '', speed: '' })}</div>
													<div class="muted">{measuring ? i18n.t('ob.measuring') : measureFailed ? i18n.t('ob.measureFailed') : hardware ? i18n.t(`ob.drive_${driveGrade(hardware)}` as MessageKey) : ''}</div>
												</div>
												{#if hardware && !measuring}
													{@const grade = driveGrade(hardware)}
													{@render fitLabel(grade === 'great' || grade === 'good' ? 'ok' : 'tight', i18n.t(grade === 'great' ? 'ob.great' : grade === 'good' ? 'ob.good' : grade === 'slow' ? 'ob.slow' : 'ob.unknown'))}
												{/if}
											</li>
											<li class={[hardware && 'done']}>
												<span class="srow-icon"><Icon name="grid" /></span>
												{#if hardware}
													{@const gpu = hardware.gpus.find((item) => !item.integrated) ?? hardware.gpus[0]}
													<div>
														<div class="hv">{gpu ? (gpu.integrated ? i18n.t('ob.gpuIntegrated') : i18n.t('ob.gpu', { name: gpu.name })) : i18n.t('ob.gpuNone')}</div>
														<div class="muted">{hardware.gpu_in_use ? i18n.t('ob.gpuUsed') : gpu && !gpu.integrated ? i18n.t('ob.gpuEngine') : i18n.t('ob.gpuIdle')}</div>
													</div>
													{#if hardware.gpu_in_use}{@render fitLabel('ok', i18n.t('ob.inUse'))}{:else}<span class="fit-label fit-tight"><Icon name="info" />{i18n.t('ob.notInUse')}</span>{/if}
												{:else}
													<div><div class="hv">{i18n.t('ob.gpuNone')}</div></div>
												{/if}
											</li>
										</ul>
									{/if}
								</div>
							{:else if step === 2}
								<div>
									<h2>{i18n.t('ob.pickTitle')}</h2>
									<p class="lead">{i18n.t('ob.pickLead')}</p>
									<div class="picks" role="group" aria-label={i18n.t('ob.pickTitle')}>
										{#each picks as item (item.tier)}
											{@const fit = fitOf(item)}
											<button type="button" class="pick" aria-pressed={item.tier === chosen} data-pick={item.tier} onclick={() => (chosen = item.tier)}>
												<span class="pk">{i18n.t(tierLabel[item.tier])}</span>
												<span class="pn"><bdi>{item.name}</bdi></span>
												<span class="pd">{i18n.t('ob.pickDesc', { size: sizeOf(item), speed: speedOf(item), text: describe(item) })}</span>
												{@render fitLabel(fit, i18n.t(fitText[fit]))}
											</button>
										{/each}
									</div>
									<Button variant="ghost" size="sm" icon="folder" class="have" onclick={() => void addFolder()}>{i18n.t('ob.haveModels')}</Button>
								</div>
							{:else if step === 3}
								<div class="ob-hero">
									<Hive rings={2} size={12} gap={2.2} lit={progress} width={150} height={132} />
									<h2>{i18n.t('ob.downloading')}<bdi>{pick.name}</bdi></h2>
									{#if downloadError}
										<div class="callout err dl-error"><Icon name="alert" /><div class="grow">{i18n.t('ob.downloadFailed', { error: downloadError })}</div><Button size="sm" onclick={() => void startDownload()}>{i18n.t('ob.retry')}</Button></div>
									{:else}
										<div class="dl">
											<div class="progress"><i style:width="{progress * 100}%"></i></div>
											<div class="prog-meta">
												<span>{job ? i18n.t('ob.got', { got: formatBytes(i18n.locale, job.downloaded_bytes), total: formatBytes(i18n.locale, job.total_bytes), rate: formatRate(i18n.locale, job.bytes_per_second ?? 0) }) : i18n.t('ob.preparing')}</span>
												<span>{eta}</span>
											</div>
										</div>
									{/if}
									<p class="lead small">{i18n.t(pick.moe ? 'ob.moeNote' : 'ob.denseNote')}</p>
								</div>
							{:else}
								<div class="ob-hero">
									<Hive rings={2} size={16} gap={3} lit="all" width={210} height={184} />
									<h2>{i18n.t('ob.readyTitle')}</h2>
									<p class="lead">{ready.kind === 'download' ? i18n.t('ob.readyDownload', { name: ready.name }) : i18n.t('ob.readyFolder', { count: ready.count })}</p>
									<div class="inline-actions">
										<Button variant="primary" icon="chat" onclick={() => void close('done', '#/chat')}>{i18n.t('ob.firstChat')}</Button>
										<Button icon="agents" onclick={() => void close('done', '#/agents')}>{i18n.t('ob.connectAgent')}</Button>
									</div>
								</div>
							{/if}
						</div>
						{#if step < 4}
							<div class="ob-foot">
								{#if step === 1 || step === 2}<Button onclick={() => (step -= 1)}>{i18n.t('common.back')}</Button>{/if}
								<span class="grow"></span>
								<Button bind:ref={nextButton} variant="primary" disabled={(step === 1 && (!hardware || measuring)) || (step === 3 && !!downloadError && !job)} onclick={next}>{nextLabel}</Button>
							</div>
						{/if}
					</div>
				</div>
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	.onboard { position: fixed; inset: var(--title-h) 0 0; z-index: 85; display: grid; place-items: center; background: var(--wall); animation: fade var(--m-dialog) var(--ease); }
	/* One height for every step, so the steps bar stays in one place; a long step scrolls inside (wave UI-8.2). */
	.ob-card { width: 820px; max-width: calc(100vw - 48px); height: 560px; max-height: calc(100% - 32px); background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 22px; box-shadow: var(--shadow); display: flex; flex-direction: column; overflow: hidden; }
	.ob-top { display: flex; align-items: center; gap: 14px; padding: 16px 20px; }
	.ob-top :global(.wsteps) { flex: 1; }
	.logo-mark { width: 22px; height: 22px; border-radius: 7px; background: var(--logo-bg); display: grid; place-items: center; box-shadow: inset 0 0 0 1px var(--logo-ring); flex: none; }
	.ob-body { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable both-edges; padding: 8px 48px 24px; display: grid; align-content: center; }
	.ob-body h2 { font: 600 28px/1.3 var(--font-display); margin: 0 0 8px; }
	.lead { color: var(--text-2); font-size: 15px; line-height: 1.7; margin: 0 0 20px; max-width: 560px; }
	.lead.small { margin-top: 18px; font-size: 14px; }
	.ob-foot { display: flex; align-items: center; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--border); }
	.ob-foot .grow { flex: 1; }
	/* A narrow or short window (200% zoom): the card starts at the top and the page scrolls, so no part of it is cut. */
	@media (max-width: 999px), (max-height: 640px) {
		.onboard { place-items: start center; overflow: auto; padding-block: 16px; }
		.ob-card { height: auto; max-height: none; }
		.ob-body { padding: 8px 24px 20px; }
	}
	.ob-hero { text-align: center; }
	.ob-hero :global(svg.hive) { display: block; margin: 0 auto 10px; }
	.ob-hero .lead { margin-inline: auto; }
	.ob-hero .inline-actions { justify-content: center; }
	.hw-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.hw-list li { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border: 1px solid var(--border); border-radius: 12px; opacity: .45; transition: opacity var(--m-panel) var(--ease); }
	.hw-list li.done { opacity: 1; }
	.hw-list .srow-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: var(--layer); color: var(--text-2); border: 1px solid var(--border); }
	.hv { font-weight: 600; }
	.picks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
	.pick { position: relative; display: grid; gap: 8px; align-content: start; text-align: start; padding: 16px; border: 1.5px solid var(--border); border-radius: var(--r-card); background: var(--surface); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.pick:hover { border-color: color-mix(in srgb, var(--accent) 50%, var(--border)); }
	.pick[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.pk { font-size: 12px; font-weight: 700; color: var(--accent); }
	.pn { font-weight: 600; font-size: 15px; }
	.pd { font-size: 12.5px; color: var(--text-2); line-height: 1.6; }
	.ob-body :global(.have) { margin-top: 14px; }
	.dl { max-width: 460px; margin: 0 auto; width: 100%; }
	.dl-error { max-width: 560px; margin-block: 8px 0; margin-inline: auto; text-align: start; }
</style>
