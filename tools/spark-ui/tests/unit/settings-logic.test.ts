import { describe, expect, it } from 'vitest';
import type { Hardware, LibraryModel } from '$lib/api/types';
import { defaultPick, driveRead, pickFit, picksFor, pickSpeed } from '$lib/features/onboarding/picks';
import { fileNameOf, nameTags, orgOf } from '$lib/features/models/model-names';
import { groupByVendor, makerImage, makerName, vendorOf, vendorOfRepo, vendors } from '$lib/features/models/vendors';
import { bestIsa, cpuDetail, driveGrade, driveLine, driveSpeed, engineCards, engineFit, engineName, engineVersion, gpuLine, memoryLine, osLine } from '$lib/features/settings/hardware';
import { translate } from '$lib/i18n';
import { appearanceDefaults, CUSTOM_CSS_LIMIT, readAppearance, storedAppearance } from '$lib/state/appearance';

const GB = 1024 ** 3;
const MIB = 1024 ** 2;
const he = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('he', key, params);
const en = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('en', key, params);

function model(id: string, extra: Partial<LibraryModel> = {}): LibraryModel {
	return { id, display_name: id, path: id, size_bytes: 1, favorite: false, available: true, missing: false, draft_only: false, ...extra };
}

function hardware(extra: Partial<Hardware> = {}): Hardware {
	return {
		cpu: { name: 'AMD Ryzen 7 7840U', cores: 8, threads: 16, performance_cores: 0, efficiency_cores: 0, isa: ['SSE4.2', 'AVX', 'AVX2', 'FMA'] },
		memory: { total_mib: 32 * 1024, available_mib: 18 * 1024 },
		gpus: [{ name: 'AMD Radeon 780M', vendor: 'amd', dedicated_mib: 512, shared_mib: 16 * 1024, integrated: true }],
		os: { name: 'Windows 11 Home', version: '24H2', build: 26100 },
		drive: { root: 'C:\\', kind: 'nvme', bus: 'NVMe', model: 'Samsung 990', total_bytes: 1000 * GB, free_bytes: 200 * GB, folder: 'C:\\Models', speed: null },
		engine_backend: 'cpu',
		gpu_in_use: false,
		...extra
	};
}

describe('appearance', () => {
	it('fills every missing or broken field with its default', () => {
		expect(readAppearance(undefined)).toEqual(appearanceDefaults);
		expect(readAppearance('nothing')).toEqual(appearanceDefaults);
		const value = readAppearance({ mica: 'yes', textScale: 'big', readingWidth: 700, names: { org: true, vendor: 3 }, customCss: 7 });
		expect(value.mica).toBe(true);
		expect(value.textScale).toBe(100);
		expect(value.readingWidth).toBe(760);
		expect(value.names).toEqual({ ...appearanceDefaults.names, org: true });
		expect(value.customCss).toBe('');
	});

	it('keeps the text size in steps of five between 90 and 130', () => {
		expect(readAppearance({ textScale: 112 }).textScale).toBe(110);
		expect(readAppearance({ textScale: 200 }).textScale).toBe(130);
		expect(readAppearance({ textScale: 10 }).textScale).toBe(90);
	});

	it('cuts custom CSS at the limit', () => {
		expect(readAppearance({ customCss: 'a'.repeat(CUSTOM_CSS_LIMIT + 50) }).customCss).toHaveLength(CUSTOM_CSS_LIMIT);
	});

	it('stores only what differs from the defaults', () => {
		expect(storedAppearance(appearanceDefaults, {})).toEqual({});
		expect(storedAppearance(appearanceDefaults, { readingWidth: 920, names: { org: true } })).toEqual({ readingWidth: 920, names: { org: true } });
		const changed = readAppearance({ readingWidth: 920, mica: false });
		expect(storedAppearance(changed, { readingWidth: 760 })).toEqual({ mica: false });
	});
});

describe('model names', () => {
	it('finds who made a model: the organization in the file, the owner of the repository, then the name (wave UI-8.4)', () => {
		const id = (fields: Partial<LibraryModel>) => vendorOf(model('a', fields))?.id;
		expect(id({ display_name: 'Qwen3 30B A3B' })).toBe('alibaba');
		expect(id({ display_name: 'gemma-3-12b' })).toBe('google');
		expect(id({ display_name: 'x', metadata: { name: 'Llama 3.1 8B' } as LibraryModel['metadata'] })).toBe('meta');
		// The maker named first: a DeepSeek model built on Qwen is a DeepSeek model.
		expect(id({ display_name: 'DeepSeek R1 0528 Qwen3 8B' })).toBe('deepseek');
		expect(id({ display_name: 'gpt-oss 20B' })).toBe('openai');
		expect(id({ display_name: 'Phi 4 mini 3.8B' })).toBe('microsoft');
		expect(id({ display_name: 'Granite Micro 3B' })).toBe('ibm');
		expect(id({ display_name: 'DictaLM 3.0 24B' })).toBe('dicta');
		expect(id({ display_name: 'TinyLlama 1.1B' })).toBeUndefined();
		// The organization in the file and the owner of the repository come before the name.
		expect(id({ display_name: 'My model', metadata: { organization: 'Meta Llama' } as LibraryModel['metadata'] })).toBe('meta');
		expect(id({ display_name: 'Coder', metadata: { repo_owner: 'mistralai' } as LibraryModel['metadata'] })).toBe('mistral');
		// Someone who only converts files says nothing, and the name decides.
		expect(id({ display_name: 'Qwen3 4B', path: 'C:/m/models--unsloth--Qwen3-4B-GGUF/snapshots/a/Qwen3-4B-Q4_K_M.gguf' })).toBe('alibaba');
		expect(id({ display_name: 'Model 7B' })).toBeUndefined();
		expect(vendorOfRepo('google/gemma-5-1b-it-GGUF')?.id).toBe('google');
		expect(vendorOfRepo('unsloth/Qwen4-35B-A3B-GGUF')?.id).toBe('alibaba');
		expect(vendorOfRepo('bartowski/unknown-thing-GGUF')).toBeUndefined();
	});

	it('a download knows the maker from the model card, and its image is the backup of a maker with no logo', () => {
		const meta = (fields: Record<string, string>) => fields as unknown as LibraryModel['metadata'];
		// The maker of the original model comes before the owner of the repository, who only converted the files.
		expect(vendorOf(model('a', { display_name: 'Model 7B', metadata: meta({ maker: 'Qwen', repo_owner: 'unsloth' }) }))?.id).toBe('alibaba');
		const unknown = model('lab-7b', { display_name: 'Lab 7B', maker_image: true, metadata: meta({ maker: 'SomeLab' }) });
		expect(vendorOf(unknown)).toBeUndefined();
		expect(vendorOf(model('known-bundler', { display_name: 'Qwen3 4B', metadata: meta({ maker: 'unsloth', repo_owner: 'unsloth' }) }))?.id).toBe('alibaba');
		expect(vendorOf(model('unknown-lab', { display_name: 'Llama 3B', metadata: meta({ maker: 'SomeLab', organization: 'Meta' }) }))).toBeUndefined();
		expect(makerImage(unknown)).toBe('/api/model-maker-image?model=lab-7b');
		expect(makerName(unknown, undefined)).toBe('SomeLab');
		// The architecture guesses only when the model card named no maker: a TinyLlama model is not a Meta model.
		const tiny = { display_name: 'TinyLlama 1.1B Chat', path: 'C:/m/tinyllama-1.1b-chat.Q4_K_M.gguf' };
		expect(vendorOf(model('t', { ...tiny, metadata: meta({ architecture: 'llama' }) }))?.id).toBe('meta');
		expect(vendorOf(model('t', { ...tiny, metadata: meta({ architecture: 'llama', maker: 'TinyLlama' }) }))).toBeUndefined();
		expect(makerImage(model('b'))).toBeUndefined();
		expect(makerName(model('b', { display_name: 'Gemma 3' }), vendorOf(model('b', { display_name: 'Gemma 3' })))).toBe('Google');
	});

	it('every maker with a logo has its file', () => {
		const files = Object.keys(import.meta.glob('../../src/lib/assets/vendors/*.{svg,png,jpg}')).map((path) => path.split('/').pop()!.replace(/\.[^.]+$/, ''));
		for (const vendor of vendors) expect(files, vendor.id).toContain(vendor.icon);
		const orgs = vendors.flatMap((vendor) => vendor.orgs);
		expect(new Set(orgs).size).toBe(orgs.length);
	});

	it('matches bundled company and lab marks for Inkling and other model families', () => {
		expect(vendorOf(model('inkling', { display_name: 'Work model', path: 'C:/Models/Inkling-2-Mini-IQ4_NL.gguf' }))?.id).toBe('thinkingmachines');
		expect(vendorOf(model('inkling', { metadata: { maker: 'Thinking Machines Lab, Inc.', repo_owner: 'ggml-org' } as LibraryModel['metadata'] }))?.id).toBe('thinkingmachines');
		expect(vendorOf(model('inkling', { metadata: { architecture: 'inkling2_loop' } as LibraryModel['metadata'] }))?.id).toBe('thinkingmachines');
		expect(vendorOfRepo('ggml-org/Inkling-2-Mini-GGUF')?.id).toBe('thinkingmachines');
		expect(vendorOfRepo('unsloth/Inkling-2-Mini-GGUF')?.id).toBe('thinkingmachines');
		expect(vendorOfRepo('unsloth/rnj-1-GGUF')?.id).toBe('essentialai');
		expect(vendorOfRepo('stanford-crfm/BioMedLM')?.id).toBe('stanford-crfm');
		expect(vendorOfRepo('bartowski/Apertus-v1-8B-GGUF')?.id).toBe('swiss-ai');
		expect(vendorOfRepo('bartowski/Sheared-LLaMA-2.7B-GGUF')?.id).toBe('princeton-nlp');
	});

	it('groups a maker at the place of its first model, keeps the order inside, and puts unknown makers last', () => {
		const models = [model('q1', { display_name: 'Qwen3 4B' }), model('x', { display_name: 'Model 7B' }), model('g', { display_name: 'Gemma 3' }), model('q2', { display_name: 'qwen3 30B' })];
		const groups = groupByVendor(models);
		expect(groups.map((group) => group.vendor?.id ?? '')).toEqual(['alibaba', 'google', '']);
		expect(groups[0]!.models.map((item) => item.id)).toEqual(['q1', 'q2']);
	});

	it('finds the organization in the folders of Hugging Face and LM Studio', () => {
		expect(orgOf('C:\\cache\\models--unsloth--Qwen3-4B-GGUF\\snapshots\\abc\\Qwen3-4B-Q4_K_M.gguf')).toBe('unsloth');
		expect(orgOf('D:\\lmstudio\\bartowski\\gemma-3-12b-it-GGUF\\gemma-3-12b-it-Q4_K_M.gguf')).toBe('bartowski');
		expect(orgOf('D:\\models\\qwen.gguf')).toBe('');
		expect(orgOf('C:\\models\\Qwen-GGUF\\qwen.gguf')).toBe('');
		expect(fileNameOf('D:\\models\\qwen.gguf')).toBe('qwen.gguf');
	});

	it('lists the other names of a model but not the shown one', () => {
		const tags = nameTags(model('qwen3-4b', { display_name: 'Qwen3 4B', path: 'D:\\m\\Qwen3-4B-Q4_K_M.gguf', metadata: { name: 'Qwen3 4B', architecture: 'qwen3' } as LibraryModel['metadata'] }), 'Qwen3 4B');
		expect(tags.quant).toBe('Q4_K_M');
		expect(tags.aliases).toEqual(['qwen3-4b', 'qwen3']);
		expect(tags.speculative).toBe(false);
	});
});

describe('hardware lines', () => {
	it('names the newest vector instructions and the cores', () => {
		const machine = hardware();
		expect(bestIsa(machine)).toBe('AVX2');
		expect(cpuDetail(machine, en)).toBe('8 cores, AVX2');
		expect(cpuDetail(hardware({ cpu: { ...machine.cpu, isa: [] } }), en)).toBe('8 cores');
		expect(bestIsa(hardware({ cpu: { ...machine.cpu, isa: ['AVX2', 'AVX512'] } }))).toBe('AVX512');
	});

	it('shows the memory, the system and the graphics card', () => {
		const machine = hardware();
		expect(memoryLine(machine, en, 'en')).toContain('free now');
		expect(osLine(machine)).toBe('Windows 11 Home · 24H2');
		expect(gpuLine(machine, en, 'en')).toBe('Built into the processor · not in use');
		expect(gpuLine(hardware({ gpus: [] }), en, 'en')).toBe('None found');
		const nvidia = hardware({ gpus: [{ name: 'RTX 4070', vendor: 'nvidia', dedicated_mib: 12 * 1024, shared_mib: 0, integrated: false }], gpu_in_use: true });
		expect(gpuLine(nvidia, he, 'he')).toContain('RTX 4070');
		expect(gpuLine(nvidia, en, 'en')).toContain('in use');
	});

	it('shows the drive with its measured speed, or says that it was not measured', () => {
		const now = Date.now();
		expect(driveLine(hardware(), en, 'en', now)).toBe('NVMe · read speed not measured yet');
		const measured = hardware({ drive: { ...hardware().drive, speed: { bytes_per_second: 2150 * MIB, measured_ms: now, source: 'test-file', bytes: 512 * MIB, elapsed_ms: 240 } } });
		expect(driveLine(measured, en, 'en', now)).toBe('NVMe · reads 2,150MB/s (measured today)');
		expect(driveSpeed('en', 512 * MIB)).toBe('512MB/s');
	});

	it('grades the drive by its measured speed, else by its kind', () => {
		const drive = hardware().drive;
		const speed = (mib: number) => hardware({ drive: { ...drive, kind: 'unknown', speed: { bytes_per_second: mib * MIB, measured_ms: 0, source: 'model', bytes: 1, elapsed_ms: 1 } } });
		expect(driveGrade(speed(2000))).toBe('great');
		expect(driveGrade(speed(500))).toBe('good');
		expect(driveGrade(speed(120))).toBe('slow');
		expect(driveGrade(hardware())).toBe('great');
		expect(driveGrade(hardware({ drive: { ...drive, kind: 'hdd' } }))).toBe('slow');
		expect(driveGrade(hardware({ drive: { ...drive, kind: 'unknown' } }))).toBe('unknown');
	});

	it('names engines and their versions', () => {
		expect(engineName('vulkan')).toBe('Vulkan');
		expect(engineName('cpu', 'avx2')).toBe('CPU · AVX2');
		expect(engineName('metal')).toBe('METAL');
		expect(engineVersion('vulkan-b6d2ba3c8e1f')).toBe('b6d2ba3c8');
	});

	it('says why an engine does not fit, and what a graphics engine gives on this computer', () => {
		const engine = (backend: string, fits = true) => ({ id: `${backend}-c4f1a2b9d03e`, backend, fits });
		const integrated = hardware();
		const nvidia = hardware({ gpus: [...integrated.gpus, { name: 'RTX 4070', vendor: 'nvidia', dedicated_mib: 12 * 1024, shared_mib: 0, integrated: false }] });
		expect(engineFit(engine('cuda', false), integrated, he)).toBe('לא נמצא כרטיס כזה במחשב.');
		expect(engineFit(engine('vulkan'), integrated, he)).toBe('במחשב הזה צפוי שיפור קטן בקריאת הודעות ארוכות.');
		expect(engineFit(engine('vulkan'), nvidia, en)).toContain('faster reading and writing');
		expect(engineFit(engine('cuda'), nvidia, en)).toContain('faster reading and writing');
		expect(engineFit(engine('cpu'), nvidia, en)).toBe('');
		expect(engineFit(engine('vulkan'), null, en)).toBe('');
		// The same rules as engine_fits in the manager: HIP needs an AMD card of its own.
		expect(engineCards('hip', integrated)).toEqual([]);
		expect(engineCards('cuda', nvidia).map((gpu) => gpu.name)).toEqual(['RTX 4070']);
		expect(engineCards('vulkan', nvidia)).toHaveLength(2);
	});
});

describe('first-run picks', () => {
	it('offers larger models to a computer with more memory', () => {
		expect(picksFor(8 * GB).map((pick) => pick.name)).toEqual(['Qwen3 1.7B', 'Qwen3 4B', 'Qwen3 30B A3B']);
		expect(picksFor(16 * GB).map((pick) => pick.name)).toEqual(['Qwen3 4B', 'Gemma 3 12B', 'Qwen3 30B A3B']);
		expect(picksFor(64 * GB).map((pick) => pick.name)).toEqual(['Qwen3 4B', 'Qwen3 30B A3B', 'gpt-oss 120B']);
		for (const memory of [8, 16, 64]) expect(picksFor(memory * GB).map((pick) => pick.tier)).toEqual(['fast', 'balanced', 'smart']);
	});

	it('every pick is a real GGUF repository', () => {
		for (const memory of [8, 16, 64]) for (const pick of picksFor(memory * GB)) expect(pick.repo).toMatch(/^[\w-]+\/[\w.-]+-GGUF$/);
	});

	it('chooses the smartest model unless it would be slow', () => {
		const roomy = picksFor(16 * GB);
		expect(pickFit(roomy[2]!, 16 * GB)).toBe('ssd');
		expect(defaultPick(roomy, 16 * GB)).toBe('smart');
		const small = picksFor(4 * GB);
		expect(pickFit(small[2]!, 4 * GB)).toBe('slow');
		expect(defaultPick(small, 4 * GB)).toBe('balanced');
	});

	it('estimates the writing speed from memory, and from the drive for a model larger than memory', () => {
		const [fast, balanced, smart] = picksFor(16 * GB);
		const nvme = 2000 * MIB;
		// A dense model in memory reads all of its weights for each word.
		expect(Math.round(pickSpeed(fast!, fast!.bytes, 16 * GB, nvme))).toBe(12);
		expect(Math.round(pickSpeed(balanced!, balanced!.bytes, 16 * GB, nvme))).toBe(4);
		// A mixture of experts larger than memory reads only its active experts, half of them from the drive.
		const fromDrive = pickSpeed(smart!, smart!.bytes, 16 * GB, nvme);
		expect(fromDrive).toBeGreaterThan(1.5);
		expect(fromDrive).toBeLessThan(3);
		// A slower drive gives a slower estimate, and the same model in a larger memory is faster.
		expect(pickSpeed(smart!, smart!.bytes, 16 * GB, 120 * MIB)).toBeLessThan(1);
		expect(pickSpeed(smart!, smart!.bytes, 32 * GB, nvme)).toBeGreaterThan(10);
		// The measured speed of the drive wins over its kind.
		const drive = hardware().drive;
		expect(driveRead(hardware())).toBe(2000 * MIB);
		expect(driveRead(hardware({ drive: { ...drive, speed: { bytes_per_second: 900 * MIB, measured_ms: 0, source: 'model', bytes: 1, elapsed_ms: 1 } } }))).toBe(900 * MIB);
		expect(driveRead(null)).toBe(400 * MIB);
	});
});
