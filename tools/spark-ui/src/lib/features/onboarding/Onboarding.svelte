<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { Catalog, Hardware } from '$lib/api/types';
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Steps from '$lib/design-system/components/Steps.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { forChat, type Fit } from '$lib/features/models/model-info';
	import { bestIsa, driveGrade, driveKind, driveSpeed } from '$lib/features/settings/hardware';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatBytes, formatRate } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { defaultPick, downloadBytes, downloadSpace, driveRead, memoryClass, pickFiles, pickFit, pickSpeed, picksFor, type ModelPick, type PickId, type Recommendation } from './picks';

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
	let chosen = $state<PickId>('qwen35');
	let catalogs = $state<Record<string, Catalog | null>>({});
	let jobId = $state('');
	let starting = $state(false);
	let downloadError = $state('');
	// "listed": the folder was scanned already. "later": the user went on without a model.
	let ready = $state<{ kind: 'download'; name: string } | { kind: 'folder' | 'listed' | 'later'; count: number }>({ kind: 'later', count: 0 });
	let folderBusy = $state<'' | 'choosing' | 'scanning'>('');
	let folderNote = $state('');
	let nextButton = $state<HTMLButtonElement | null>(null);

	const stepNames = $derived([i18n.t('ob.step1'), i18n.t('ob.step2'), i18n.t('ob.step3'), i18n.t('ob.step4'), i18n.t('ob.step5')]);
	const total = $derived(hardware ? hardware.memory.total_mib * MIB : (live.metrics?.memory?.total_bytes ?? 0));
	const picks = $derived(picksFor(total));
	const pick = $derived(picks.find((item) => item.id === chosen) ?? picks[1]!);
	const free = $derived(downloadSpace(hardware, live.downloads?.directory));
	const job = $derived(jobId ? live.downloads?.jobs.find((item) => item.id === jobId) : undefined);
	const progress = $derived(job && job.total_bytes > 0 ? Math.min(1, job.downloaded_bytes / job.total_bytes) : 0);
	const roleLabel: Record<PickId, MessageKey> = { lfm3: 'ob.roleFast', qwen35: 'ob.roleDaily', gemma4: 'ob.roleLanguages', qwen4: 'ob.roleSmart' };
	const recommendedLabel: Record<Recommendation, MessageKey> = { best: 'ob.recommended', streaming: 'ob.recommendedStreaming', regular: 'ob.recommendedRegular' };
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
			folderNote = '';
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
		void loadCatalogs();
		if (!hardware.drive.speed) {
			measuring = true;
			try {
				hardware = await api.measureDrive();
			} catch {
				measureFailed = true;
			} finally {
				measuring = false;
			}
		}
		// The speed of the drive decides whether a model larger than memory is a good first choice.
		chosen = defaultPick(picks, total, driveRead(hardware), free);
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

	// Everything that downloads, with the part that reads images.
	function sizeOf(item: ModelPick): string {
		const catalog = catalogs[item.repo];
		const size = formatBytes(i18n.locale, downloadBytes(item, catalog, total));
		return catalog ? size : i18n.t('ob.about', { size });
	}

	function speedOf(item: ModelPick): string {
		const tokens = pickSpeed(item, total, driveRead(hardware));
		return tokens < 1 ? i18n.t('ob.speedSlow') : i18n.t('ob.speed', { count: Math.round(tokens) });
	}

	function describe(item: ModelPick): string {
		if (item.id === 'lfm3') return i18n.t('ob.lfm3Desc');
		if (item.id === 'qwen35') return i18n.t('ob.qwen35Desc');
		if (item.id === 'gemma4') return i18n.t('ob.gemma4Desc');
		const fit = pickFit(item, total);
		if (item.experts && (fit === 'ssd' || fit === 'slow')) return i18n.t('ob.qwen4Experts', { used: item.experts.used, count: item.experts.count });
		return i18n.t('ob.qwen4Desc');
	}

	function lacksSpace(item: ModelPick): boolean {
		return free !== undefined && downloadBytes(item, catalogs[item.repo], total) > free;
	}

	async function startDownload() {
		if (starting) return;
		starting = true;
		downloadError = '';
		try {
			const catalog = catalogs[pick.repo] ?? (catalogs[pick.repo] = await api.getCatalog(pick.repo));
			// A model that reads images downloads with the part that does it (mmproj).
			const { model: file, projector } = pickFiles(pick, catalog, total);
			if (!file) throw new Error(i18n.t('ob.noFile'));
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

	// What happens to the folder shows here, in the wizard: it is chosen, scanned, and then it ends the wizard or says why not.
	async function addFolder() {
		if (folderBusy) return;
		folderBusy = 'choosing';
		folderNote = '';
		try {
			const folder = await api.browseFolder();
			if (folder.cancelled || !folder.path) return;
			folderBusy = 'scanning';
			const result = await api.addModelFolder(folder.path);
			live.apply('library', await api.getLibrary());
			// The wizard was closed or moved on while the folder was read.
			if (!shell.onboardingOpen || step !== 2) return;
			if (result.models === 0) {
				folderNote = i18n.t('ob.folderEmpty');
				return;
			}
			ready = { kind: result.listed ? 'listed' : 'folder', count: result.models };
			step = 4;
		} catch (reason) {
			folderNote = i18n.t('ob.folderFailed', { error: failure(reason) });
		} finally {
			folderBusy = '';
		}
	}

	// On to the end of the wizard without choosing a model.
	function later() {
		ready = { kind: 'later', count: (live.library?.models ?? []).filter((model) => forChat(model) && model.available).length };
		step = 4;
	}

	const readyText = $derived(
		ready.kind === 'download' ? i18n.t('ob.readyDownload', { name: ready.name })
		: ready.kind === 'folder' ? i18n.t('ob.readyFolder', { count: ready.count })
		: ready.kind === 'listed' ? i18n.t('ob.readyListed', { count: ready.count })
		: ready.count > 0 ? i18n.t('ob.readyModels', { count: ready.count })
		: i18n.t('ob.readyLater')
	);
	const noModel = $derived(ready.kind === 'later' && ready.count === 0);

	const nextLabel = $derived(step === 0 ? i18n.t('ob.start') : step === 2 ? i18n.t('ob.download') : step === 3 ? i18n.t('ob.continueBackground') : i18n.t('common.next'));
	const memoryText = $derived.by(() => {
		const size = memoryClass(total);
		return i18n.t(size === 32 ? 'ob.memoryLarge' : size === 16 ? 'ob.memoryMedium' : size === 8 ? 'ob.memorySmall' : 'ob.memoryTiny');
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
				<div class="onboard" data-state={props['data-state']} data-fades="cover" dir={scope.dir} lang={scope.locale}>
					<div {...props} class="ob-card" data-fades="window" data-onboarding data-step={step + 1}>
						<Dialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps} class="sr-only">{i18n.t('ob.title')}</h2>{/snippet}</Dialog.Title>
						<div class="ob-top">
							<BrandMark size={24} />
							<Steps steps={stepNames} current={step} label={i18n.t('ob.steps')} />
							{#if step < 4}<Button size="sm" variant="ghost" onclick={() => void close(step === 3 ? 'done' : 'skipped')}>{i18n.t('ob.skip')}</Button>{/if}
						</div>
						<div class="ob-body">
							{#if step === 0}
								<div class="ob-hero">
									<BrandMark size={168} motion="boot" />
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
												{#if hardware}{@render fitLabel(memoryClass(total) >= 8 ? 'ok' : 'tight', i18n.t(memoryClass(total) >= 8 ? 'ob.fits' : 'ob.tight'))}{/if}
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
										{#each picks as item (item.id)}
											{@const fit = pickFit(item, total)}
											<button type="button" class="pick" aria-pressed={item.id === chosen} data-pick={item.id} onclick={() => (chosen = item.id)}>
												<span class="pk">{i18n.t(roleLabel[item.id])}{#if item.recommended}<span class="rec">{i18n.t(recommendedLabel[item.recommended])}</span>{/if}</span>
												<span class="pn"><bdi>{item.name}</bdi></span>
												<span class="pd">{i18n.t('ob.pickDesc', { size: sizeOf(item), speed: speedOf(item), text: describe(item) })}</span>
												<span class="fits">
													{@render fitLabel(fit, i18n.t(fitText[fit]))}
													{#if lacksSpace(item)}<span class="fit-label fit-tight" data-no-space><Icon name="drive" />{i18n.t('ob.noSpace', { free: formatBytes(i18n.locale, free ?? 0) })}</span>{/if}
												</span>
											</button>
										{/each}
									</div>
									<div class="have">
										<Button variant="ghost" size="sm" icon="folder" aria-disabled={folderBusy !== ''} onclick={() => void addFolder()}>{i18n.t(folderBusy === 'choosing' ? 'ob.folderChoosing' : folderBusy === 'scanning' ? 'ob.folderScanning' : 'ob.haveModels')}</Button>
									</div>
									<div role="status">{#if folderNote}<div class="callout err folder-note"><Icon name="alert" /><div class="grow">{folderNote}</div></div>{/if}</div>
								</div>
							{:else if step === 3}
								<div class="ob-hero">
									<Hive rings={2} size={12} gap={2.2} lit={progress} width={150} height={132} />
									<h2>{i18n.t('ob.downloading')}<bdi>{pick.name}</bdi></h2>
									{#if downloadError}
										<div class="callout err dl-error"><Icon name="alert" /><div class="grow">{i18n.t('ob.downloadFailed', { error: downloadError })}</div><Button size="sm" onclick={() => void startDownload()}>{i18n.t('ob.retry')}</Button></div>
									{:else}
										<div class="dl">
											<div class="progress"><Fill value={progress} /></div>
											<div class="prog-meta">
												<span>{job ? i18n.t('ob.got', { got: formatBytes(i18n.locale, job.downloaded_bytes), total: formatBytes(i18n.locale, job.total_bytes), rate: formatRate(i18n.locale, job.bytes_per_second ?? 0) }) : i18n.t('ob.preparing')}</span>
												<span>{eta}</span>
											</div>
										</div>
									{/if}
									<p class="lead small">{i18n.t(pick.experts ? 'ob.moeNote' : 'ob.denseNote')}</p>
								</div>
							{:else}
								<div class="ob-hero">
									<BrandMark size={168} motion="ambient" />
									<h2>{i18n.t(noModel ? 'ob.laterTitle' : 'ob.readyTitle')}</h2>
									<p class="lead">{readyText}</p>
									<div class="inline-actions">
										{#if noModel}
											<Button variant="primary" icon="models" onclick={() => void close('done', '#/models')}>{i18n.t('ob.toModels')}</Button>
											<Button icon="chat" onclick={() => void close('done', '#/chat')}>{i18n.t('ob.toChat')}</Button>
										{:else}
											<Button variant="primary" icon="chat" onclick={() => void close('done', '#/chat')}>{i18n.t('ob.firstChat')}</Button>
											<Button icon="agents" onclick={() => void close('done', '#/agents')}>{i18n.t('ob.connectAgent')}</Button>
										{/if}
									</div>
								</div>
							{/if}
						</div>
						{#if step < 4}
							<div class="ob-foot">
								{#if step === 1 || step === 2}<Button onclick={() => (step -= 1)}>{i18n.t('common.back')}</Button>{/if}
								<span class="grow"></span>
								{#if step === 2}<Button variant="ghost" onclick={later}>{i18n.t('ob.later')}</Button>{/if}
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
	.onboard { position: fixed; inset: var(--title-h) 0 0; z-index: 85; display: grid; place-items: center; background: var(--wall); }
	/* One height for every step, so the steps bar stays in one place; a long step scrolls inside (wave UI-8.2). */
	.ob-card { width: 820px; max-width: calc(100vw - 48px); height: 640px; max-height: calc(100% - 32px); background: var(--float); color: var(--text); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); display: flex; flex-direction: column; overflow: hidden; }
	.ob-top { display: flex; align-items: center; gap: 14px; padding: 16px 20px; }
	.ob-top :global(.wsteps) { flex: 1; }
	.ob-body { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable both-edges; padding: 8px 48px 24px; display: grid; align-content: safe center; }
	.ob-body h2 { font: 600 26px/1.3 var(--font-display); margin: 0 0 8px; }
	.lead { color: var(--text-2); font-size: 16px; line-height: 1.7; margin: 0 0 20px; max-width: 560px; }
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
	.ob-hero :global(.brand-mark) { display: block; margin: 0 auto 10px; }
	.ob-hero .lead { margin-inline: auto; }
	.ob-hero .inline-actions { justify-content: center; }
	.hw-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.hw-list li { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 14px; border: 1px solid transparent; border-radius: var(--r-s); opacity: .45; transition: opacity var(--m-panel) var(--ease); background: var(--inner); }
	.hw-list li.done { opacity: 1; }
	.hw-list .srow-icon { width: 32px; height: 32px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); color: var(--text-2); border: 1px solid transparent; }
	.hv { font-weight: 600; }
	.picks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
	.pick { position: relative; display: grid; gap: 6px; align-content: start; text-align: start; padding: 12px 16px; border: 1px solid transparent; border-radius: var(--r-card); background: var(--inner); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.pick:hover { background: var(--btn-hover); }
	.pick[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); }
	.pk { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 20px; font-size: 12px; font-weight: 700; color: var(--accent); }
	.rec { padding: 1px 8px; border-radius: 999px; --corner: round; background: var(--accent-soft); color: var(--accent); font-size: 12px; }
	.pn { font-weight: 600; font-size: 16px; }
	.pd { font-size: 13px; color: var(--text-2); line-height: 1.6; }
	.fits { display: flex; flex-wrap: wrap; gap: 2px 14px; }
	.have { margin-top: 14px; }
	.folder-note { margin-top: 8px; }
	.dl { max-width: 460px; margin: 0 auto; width: 100%; }
	.dl-error { max-width: 560px; margin-block: 8px 0; margin-inline: auto; text-align: start; }
</style>
