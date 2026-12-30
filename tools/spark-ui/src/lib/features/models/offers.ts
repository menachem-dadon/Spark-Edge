// A model that can be downloaded, as Discover shows it: a result of the search, a model that was saved for later, or one that is
// recommended for this computer. Plain functions, so the tests can check every case.
import type { Catalog, LibraryModel, SearchModel } from '$lib/api/types';
import type { MessageKey } from '$lib/i18n';
import { pickSpeed, pickView, type OfferedModel } from '$lib/features/onboarding/picks';
import { sizeSpeed, sizeView, type FitView } from './fit';
import { bestOf } from './model-info';
import { knownModel, knownRepo, type Suggestion } from './suggestions';

// One file to download. A model in several parts is one file here.
export interface OfferFile {
	name: string;
	quant: string;
	size_bytes: number;
	parts?: number;
}

export interface Offer {
	repo: string;
	name: string;
	owner: string;
	moe: boolean;
	// Counts of weights. 0: not known. ple: a lookup table that costs almost nothing while the model writes.
	params: number;
	active: number;
	ple: number;
	context: number;
	downloads: number;
	tools: boolean;
	reasoning: boolean;
	audio: boolean;
	// The model that the files are another version of.
	base: string;
	// The versions of the model that are known, and the name of the recommended one. A saved model knows only the one it has.
	files: OfferFile[];
	best: string;
	// The versions of the part that reads images, and of the part that makes writing faster.
	vision: OfferFile[];
	mtp: OfferFile[];
}

// What this computer has: all its memory, how fast its drive reads, and the room for downloads when it is known.
export interface Computer {
	memory: number;
	drive: number;
	free?: number;
}

const list = (files: readonly { name: string; quant?: string; size_bytes: number; parts?: number }[] = []): OfferFile[] =>
	files.map(({ name, quant = '', size_bytes, parts = 1 }) => (parts > 1 ? { name, quant, size_bytes, parts } : { name, quant, size_bytes }));

// "unsloth/Qwen4-35B-A3B-GGUF" -> "Qwen4-35B-A3B"
export function repoName(repo: string): string {
	const name = repo.split('/').pop() ?? repo;
	return name.replace(/[-_.]+(i\d+[-_.])?gguf$/i, '') || name;
}

const blank = (repo: string): Offer => ({
	repo, name: knownRepo(repo)?.name ?? repoName(repo), owner: repo.includes('/') ? repo.split('/')[0]! : '', moe: false, params: 0, active: 0, ple: 0, context: 0, downloads: 0,
	tools: false, reasoning: false, audio: false, base: '', files: [], best: '', vision: [], mtp: []
});

// A result of the search, before its list of files is here.
export const offerOfSearch = (model: SearchModel): Offer => ({ ...blank(model.id), downloads: model.downloads });

export function offerOfSuggestion(item: Suggestion): Offer {
	const quant = quantOfName(item.file);
	return {
		...blank(item.repo), name: item.name, moe: Boolean(item.experts), params: item.params, active: item.active ?? 0, ple: item.ple ?? 0,
		files: [{ name: item.file, quant, size_bytes: item.bytes }], best: item.file,
		vision: item.projector ? [{ name: item.projector.file, quant: quantOfName(item.projector.file), size_bytes: item.projector.bytes }] : []
	};
}

function quantOfName(file: string): string {
	return /((?:UD-)?I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32)/i.exec(file.split(/[\\/]/).pop() ?? file)?.[1]?.toUpperCase() ?? '';
}

export function offerOfCatalog(catalog: Catalog, computer: Computer): Offer {
	const known = knownModel(repoName(catalog.repo), catalog.params ?? 0);
	const offer: Offer = {
		...blank(catalog.repo), moe: catalog.moe, params: catalog.params ?? 0, active: catalog.active_params ?? 0, ple: known?.ple ?? 0, context: catalog.context_length ?? 0,
		downloads: catalog.downloads, tools: catalog.supports_tools === true, reasoning: catalog.supports_reasoning === true, audio: catalog.supports_audio === true, base: catalog.base_model ?? '',
		files: list(catalog.files), vision: list(catalog.projectors), mtp: list(catalog.mtp_files)
	};
	if (known) Object.assign(offer, { moe: Boolean(known.experts), params: known.params, active: known.active ?? 0 });
	const vision = preferred(offer.vision);
	return { ...offer, best: bestOf(offer.files, (file) => !judged(offer, file, computer, vision?.size_bytes).view.why)?.name ?? '' };
}

// The part that is chosen first: 16 bits, which every graphics card and processor reads well.
export const preferred = (files: readonly OfferFile[]): OfferFile | undefined => files.find((file) => /f16/i.test(file.quant || file.name)) ?? files[0];

// How one version works on this computer, with the part that reads images when it comes too, and about how fast it writes.
export function judged(offer: Offer, file: OfferFile, computer: Computer, visionBytes = 0): { view: FitView; speed?: number } {
	const known = knownModel(offer.name, offer.params);
	if (known) {
		// Another version of a known model has the same division, in another size.
		const times = file.size_bytes / known.bytes;
		const pick: OfferedModel = {
			...known, bytes: file.size_bytes, shared: known.shared * times, streamed: (known.streamed ?? 0) * times,
			experts: known.experts && { ...known.experts, bytes: known.experts.bytes * times }, projector: visionBytes > 0 ? { file: '', bytes: visionBytes } : undefined
		};
		const speed = pickSpeed(pick, computer.memory, computer.drive);
		return { view: pickView(pick, computer.memory, computer.drive), speed };
	}
	const speed = sizeSpeed(file.size_bytes, offer.moe, offer.params, offer.active, computer.memory, computer.drive);
	return { view: sizeView(file.size_bytes, offer.moe, computer.memory, speed, visionBytes), speed };
}

// What the code of a quantization says about the answers, in words. Undefined for a code that is not known.
export function qualityOf(quant: string): MessageKey | undefined {
	const code = quant.toUpperCase();
	if (/(^|[-_])(BF|FP?)(16|32)(?![0-9])/.test(code)) return 'quality.full';
	const bits = Number(/(?:^|[-_])(?:I|T)?Q(\d)/.exec(code)?.[1] ?? 0);
	if (bits >= 8) return 'quality.same';
	if (bits >= 6) return 'quality.high6';
	if (bits === 5) return 'quality.high';
	if (bits === 4) return /_X*S$/.test(code) ? 'quality.balancedSmall' : 'quality.balanced';
	if (bits === 3) return 'quality.low';
	return bits > 0 ? 'quality.lowest' : undefined;
}

// A model that the user saved for later: what its card shows, so nothing is asked from Hugging Face before a click.
export interface SavedModel extends Offer {
	// When it was saved (Unix milliseconds).
	at: number;
	// The files that come with the model, by name. Empty: without it.
	withVision: string;
	withMtp: string;
}

// All the choices of the interface share 256 KB in the manager, and with the longest names these take less than 200 KB of them.
export const MOST_SAVED = 100;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// What the settings hold can come from another version of the program or from a backup, so only what is in order is used.
export function readSaved(values: unknown): SavedModel[] {
	if (!Array.isArray(values)) return [];
	const text = (value: unknown) => (typeof value === 'string' ? value : '');
	const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
	const files = (value: unknown): OfferFile[] => (Array.isArray(value) ? value : []).filter(isRecord).map((file) => ({ name: text(file.name), quant: text(file.quant), size_bytes: count(file.size_bytes), parts: count(file.parts) || 1 })).filter((file) => file.name && file.size_bytes);
	const result: SavedModel[] = [];
	for (const value of values) {
		if (!isRecord(value) || !/^[\w-][\w.-]*\/[\w.-]+$/.test(text(value.repo)) || result.some((item) => item.repo === value.repo)) continue;
		const empty = blank(text(value.repo));
		result.push({
			...empty, name: text(value.name) || empty.name, moe: value.moe === true, params: count(value.params), active: count(value.active), ple: count(value.ple), context: count(value.context),
			downloads: count(value.downloads), tools: value.tools === true, reasoning: value.reasoning === true, audio: value.audio === true, base: text(value.base),
			files: list(files(value.files)).slice(0, 1), best: text(value.best), vision: list(files(value.vision)), mtp: list(files(value.mtp)),
			at: count(value.at), withVision: text(value.withVision), withMtp: text(value.withMtp)
		});
	}
	return result;
}

// What downloads: the model and the chosen files beside it.
export function savedBytes(saved: SavedModel): number {
	const size = (files: readonly OfferFile[], name: string) => files.find((file) => file.name === name)?.size_bytes ?? 0;
	return (saved.files[0]?.size_bytes ?? 0) + size(saved.vision, saved.withVision) + size(saved.mtp, saved.withMtp);
}

// Words that a name can have or not have for the same model.
const NOISE = new Set(['gguf', 'imatrix', 'i1', 'qat', 'it', 'instruct', 'chat', 'hf', 'ud']);

// The name of a model without its version and its spelling: "Qwen_Qwen3-30B-A3B-Instruct-Q4_K_M.gguf" -> "qwen330ba3b".
export function modelKey(name: string): string {
	const plain = (name.split('/').pop() ?? name).toLowerCase().replace(/\.gguf$/, '').replace(/[\s_]+/g, '-').replace(/-(ud-)?(i?q\d(-[a-z0-9]{1,2})*|bf16|f16|f32)(?=-gguf$|$)/, '');
	return plain.split('-').filter((word) => word && !NOISE.has(word)).join('');
}

// The names of a repository. Some converters put the owner before the name: "bartowski/Qwen_Qwen3-30B-A3B-GGUF".
function keysOf(repo: string): Set<string> {
	const name = repo.split('/').pop() ?? repo;
	return new Set([modelKey(name), ...(name.includes('_') ? [modelKey(name.slice(name.indexOf('_') + 1))] : [])].filter(Boolean));
}

// The same model in the library, from another repository or in another version: the same original model, or the same name. In both
// cases the number of weights is close too, as a small test copy can have the same name.
export function twinOf(offer: Pick<Offer, 'repo' | 'name' | 'base' | 'params'>, library: readonly LibraryModel[]): LibraryModel | undefined {
	const keys = keysOf(offer.repo).add(modelKey(offer.name));
	const same = (one: string | undefined, other: string) => Boolean(one) && one!.toLowerCase() === other.toLowerCase();
	return library.find((model) => {
		if (model.draft_only || (!model.available && !model.folder_missing)) return false;
		const meta = model.metadata ?? {};
		const params = meta.params ?? 0;
		if (params > 0 && offer.params > 0 && (params < offer.params * 0.7 || params > offer.params * 1.4)) return false;
		if (same(meta.source_repo, offer.repo) || same(meta.source_base, offer.base)) return true;
		return [model.display_name, model.auto_name ?? '', meta.name ?? ''].some((name) => name && keys.has(modelKey(name)));
	});
}

// Why a saved model is in its place in the list, from the first group to the last: it can be downloaded now, the drive has no room
// for it, the same model is here already, or this computer is too small for it.
export type SavedReason = 'now' | 'room' | 'here' | 'none';

export interface SavedPlace {
	reason: SavedReason;
	// In the first group, a model that is whole in memory comes before one that is close to the limit or reads from the SSD, and one
	// that is not known yet is last.
	rank: number;
	missingBytes: number;
	twin?: LibraryModel;
}

export function placeOf(saved: SavedModel, computer: Computer, library: readonly LibraryModel[]): SavedPlace {
	const file = saved.files[0];
	const vision = saved.vision.find((part) => part.name === saved.withVision)?.size_bytes;
	const view = file && judged(saved, file, computer, vision).view;
	const missingBytes = computer.free === undefined ? 0 : Math.max(0, savedBytes(saved) - computer.free);
	const twin = twinOf(saved, library);
	const rank = !view ? 2 : view.fit === 'ok' ? 0 : 1;
	return { reason: view?.why ? 'none' : twin ? 'here' : missingBytes > 0 ? 'room' : 'now', rank, missingBytes, twin };
}

const REASONS: readonly SavedReason[] = ['now', 'room', 'here', 'none'];

// The saved models in the order that helps most: first what is worth a download now. In one group the last saved is first.
export function orderSaved(saved: readonly SavedModel[], computer: Computer, library: readonly LibraryModel[]): SavedModel[] {
	return saved
		.map((item) => ({ item, place: placeOf(item, computer, library) }))
		.sort((a, b) => REASONS.indexOf(a.place.reason) - REASONS.indexOf(b.place.reason) || (a.place.reason === 'now' ? a.place.rank - b.place.rank : 0) || b.item.at - a.item.at)
		.map(({ item }) => item);
}

// A download of this model that ended after it was saved, in any version: it is in the library, so it is not something for later. The
// list of downloads forgets, so the library is asked too.
export function arrived(saved: SavedModel, jobs: readonly { url: string; status: string; part_of?: string; completed_at?: number | null }[], library: readonly LibraryModel[] = []): boolean {
	const here = library.some((model) => model.available && !model.draft_only && model.metadata?.source_repo === saved.repo && (model.added_ms ?? 0) > saved.at);
	return here || jobs.some((job) => job.status === 'completed' && !job.part_of && (job.completed_at ?? 0) * 1000 > saved.at && job.url.startsWith(`https://huggingface.co/${saved.repo}/`));
}

// How many days ago, by the calendar.
export function daysSince(at: number, now = Date.now()): number {
	const day = (time: number) => new Date(time).setHours(0, 0, 0, 0);
	return Math.max(0, Math.round((day(now) - day(at)) / 86_400_000));
}
