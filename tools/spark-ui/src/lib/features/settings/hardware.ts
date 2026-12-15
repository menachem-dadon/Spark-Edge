// The lines of the hardware card (Settings > Engine and hardware) and of the first-run wizard, from GET /api/hardware.
import type { EnginePackage, Hardware, HardwareGpu } from '$lib/api/types';
import { formatBytes, formatNumber } from '$lib/format';
import type { Locale, MessageKey, Params } from '$lib/i18n';
import { day } from '$lib/time';

type Translate = (key: MessageKey, params?: Params) => string;

const MIB = 1024 ** 2;

// The newest vector instructions of the processor. The engine is built for them, and they decide its speed.
export function bestIsa(hardware: Hardware): string {
	const isa = hardware.cpu.isa;
	return isa.includes('AVX512') ? 'AVX512' : isa.includes('AVX2') ? 'AVX2' : isa.includes('AVX') ? 'AVX' : '';
}

export function cpuDetail(hardware: Hardware, t: Translate): string {
	const cores = hardware.cpu.cores || hardware.cpu.threads;
	const isa = bestIsa(hardware);
	return isa ? t('hw.coresIsa', { count: cores, isa }) : t('hw.cores', { count: cores });
}

export function memoryLine(hardware: Hardware, t: Translate, locale: Locale): string {
	return t('hw.memory', { total: formatBytes(locale, hardware.memory.total_mib * MIB), free: formatBytes(locale, hardware.memory.available_mib * MIB) });
}

const driveKinds: Record<Hardware['drive']['kind'], MessageKey> = { nvme: 'hw.nvme', ssd: 'hw.ssd', hdd: 'hw.hdd', unknown: 'hw.driveUnknown' };

export function driveKind(hardware: Hardware, t: Translate): string {
	return t(driveKinds[hardware.drive.kind]);
}

// "2,150MB/s": the read speed as the activity screen shows it.
export function driveSpeed(locale: Locale, bytesPerSecond: number): string {
	return `${formatNumber(locale, bytesPerSecond / MIB, 0)}MB/s`;
}

export function driveLine(hardware: Hardware, t: Translate, locale: Locale, now = Date.now()): string {
	const speed = hardware.drive.speed;
	if (!speed) return t('hw.driveNotMeasured', { kind: driveKind(hardware, t) });
	return t('hw.driveMeasured', { kind: driveKind(hardware, t), speed: driveSpeed(locale, speed.bytes_per_second), when: day(locale, t, speed.measured_ms, now) });
}

export function gpuLine(hardware: Hardware, t: Translate, locale: Locale): string {
	const gpu = hardware.gpus.find((item) => !item.integrated) ?? hardware.gpus[0];
	if (!gpu) return t('hw.gpuNone');
	const use = hardware.gpu_in_use ? t('hw.inUse') : t('hw.notInUse');
	if (gpu.integrated) return t('hw.gpuIntegrated', { use });
	return t('hw.gpu', { name: gpu.name, memory: formatBytes(locale, gpu.dedicated_mib * MIB), use });
}

export function osLine(hardware: Hardware): string {
	return [hardware.os.name, hardware.os.version].filter(Boolean).join(' · ');
}

// Fast drives make models larger than the memory usable: Spark Edge reads the experts it needs from the drive.
export type DriveGrade = 'great' | 'good' | 'slow' | 'unknown';

export function driveGrade(hardware: Hardware): DriveGrade {
	const speed = hardware.drive.speed?.bytes_per_second ?? 0;
	if (speed > 0) return speed >= 1500 * MIB ? 'great' : speed >= 400 * MIB ? 'good' : 'slow';
	return hardware.drive.kind === 'nvme' ? 'great' : hardware.drive.kind === 'ssd' ? 'good' : hardware.drive.kind === 'hdd' ? 'slow' : 'unknown';
}

// The name of an engine, such as "Vulkan" or "CUDA". The built-in engine adds its processor variant, such as "CPU · AVX2".
export function engineName(backend: string, variant = ''): string {
	const names: Record<string, string> = { cpu: 'CPU', cuda: 'CUDA', vulkan: 'Vulkan', hip: 'HIP', sycl: 'SYCL' };
	const name = names[backend] ?? backend.toUpperCase();
	return variant ? `${name} · ${variant.toUpperCase()}` : name;
}

// The version of an engine package: the first 9 characters of its commit, as in the engine ids "vulkan-<commit>".
export function engineVersion(id: string): string {
	return id.slice(id.indexOf('-') + 1, id.indexOf('-') + 10);
}

const engineText: Record<string, MessageKey> = { cpu: 'engine.cpuDesc', cuda: 'engine.cudaDesc', vulkan: 'engine.vulkanDesc', hip: 'engine.hipDesc', sycl: 'engine.syclDesc' };

export function engineDescription(engine: EnginePackage, t: Translate): string {
	return t(engineText[engine.backend] ?? 'engine.otherDesc');
}

// The cards of this computer that an engine can use, as engine_fits in sparkmoe.cpp.
export function engineCards(backend: string, hardware: Hardware): HardwareGpu[] {
	return hardware.gpus.filter(
		(gpu) => backend === 'vulkan' || (backend === 'cuda' && gpu.vendor === 'nvidia') || (backend === 'hip' && gpu.vendor === 'amd' && !gpu.integrated) || (backend === 'sycl' && gpu.vendor === 'intel')
	);
}

// Why an engine does not fit this computer, or what a graphics engine gives here: a card inside the processor
// mostly reads long prompts faster, and a card of its own also writes faster when the model fits in its memory.
export function engineFit(engine: EnginePackage, hardware: Hardware | null, t: Translate): string {
	if (!engine.fits) return t('engine.noCard');
	if (engine.backend === 'cpu' || !hardware) return '';
	const cards = engineCards(engine.backend, hardware);
	if (cards.length === 0) return '';
	return t(cards.some((gpu) => !gpu.integrated) ? 'engine.gainLarge' : 'engine.gainSmall');
}
