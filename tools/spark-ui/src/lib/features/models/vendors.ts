// Who made a model, for its logo and for "group by maker" (wave UI-8.4). The logos are files of LobeHub Icons (MIT),
// in src/lib/assets/vendors; they are trademarks of their owners and only show who made the model.
import type { LibraryModel } from '$lib/api/types';
import { orgOf } from './model-names';

export interface Vendor {
	id: string;
	name: string;
	// The file of the logo, without its file extension. Without a file the model gets the general icon.
	icon?: string;
	// A logo in one color takes the color of the text.
	mono?: boolean;
	// Words in a model name, such as Qwen or Gemma.
	names?: RegExp;
	// The name of the maker in the file (general.organization) and on Hugging Face, in lower case without signs.
	orgs: string[];
	// A repository under this organization can also contain conversions of other models.
	repoPacker?: boolean;
}

export const vendors: readonly Vendor[] = [
	{ id: 'alibaba', name: 'Alibaba', icon: 'qwen-color', names: /qwen|qwq|qvq/i, orgs: ['qwen', 'alibaba', 'alibabanlp', 'alibabacloud'] },
	{ id: 'google', name: 'Google', icon: 'google-color', names: /gemma|gemini/i, orgs: ['google', 'googledeepmind'] },
	{ id: 'meta', name: 'Meta', icon: 'meta-color', names: /(?<![a-z])(code)?llama(?!index)/i, orgs: ['meta', 'metallama', 'facebook', 'metaai'] },
	{ id: 'mistral', name: 'Mistral AI', icon: 'mistral-color', names: /mistral|mixtral|ministral|magistral|devstral|codestral|pixtral|voxtral/i, orgs: ['mistralai', 'mistral'] },
	{ id: 'deepseek', name: 'DeepSeek', icon: 'deepseek-color', names: /deepseek/i, orgs: ['deepseek', 'deepseekai'] },
	{ id: 'microsoft', name: 'Microsoft', icon: 'microsoft-color', names: /(?<![a-z])phi(?![a-z])|(?<![a-z])phi\d/i, orgs: ['microsoft'] },
	{ id: 'openbmb', name: 'OpenBMB', icon: 'minicpm', names: /minicpm/i, orgs: ['openbmb'] },
	{ id: 'liquid', name: 'Liquid AI', icon: 'liquid', mono: true, names: /(?<![a-z])lfm/i, orgs: ['liquidai', 'liquid'] },
	{ id: 'inclusionai', name: 'inclusionAI', icon: 'ling-color', names: /(?<![a-z])(ling|ring|ming)(?![a-z])/i, orgs: ['inclusionai'] },
	{ id: 'dicta', name: 'Dicta', icon: 'dicta', names: /dictalm/i, orgs: ['dicta', 'dictail'] },
	{ id: 'openai', name: 'OpenAI', icon: 'openai', mono: true, names: /gpt-?oss/i, orgs: ['openai'] },
	{ id: 'ibm', name: 'IBM', icon: 'ibm', mono: true, names: /granite/i, orgs: ['ibm', 'ibmgranite'] },
	{ id: 'nvidia', name: 'NVIDIA', icon: 'nvidia-color', names: /nemotron|(?<![a-z])nvidia/i, orgs: ['nvidia'] },
	{ id: 'huggingface', name: 'Hugging Face', icon: 'huggingface-color', names: /smollm|smolvlm/i, orgs: ['huggingface', 'huggingfacetb', 'huggingfacem4'] },
	{ id: 'zhipu', name: 'Zhipu AI', icon: 'zhipu-color', names: /(?<![a-z])(chat)?glm|codegeex/i, orgs: ['zhipu', 'zhipuai', 'thudm', 'zaiorg', 'zai'] },
	{ id: 'moonshot', name: 'Moonshot AI', icon: 'moonshot', mono: true, names: /kimi|moonlight/i, orgs: ['moonshotai', 'moonshot'] },
	{ id: 'tencent', name: 'Tencent', icon: 'tencent-color', names: /hunyuan/i, orgs: ['tencent', 'tencenthunyuan'] },
	{ id: 'baidu', name: 'Baidu', icon: 'baidu-color', names: /ernie/i, orgs: ['baidu', 'paddlepaddle'] },
	{ id: 'lg', name: 'LG AI Research', icon: 'lg-color', names: /exaone/i, orgs: ['lgaiexaone', 'lg', 'lgai'] },
	{ id: 'ai2', name: 'Ai2', icon: 'ai2-color', names: /olmo|tulu|molmo/i, orgs: ['allenai', 'ai2'] },
	{ id: 'cohere', name: 'Cohere', icon: 'cohere-color', names: /command[-_ ]?(r|a)(?![a-z])|(?<![a-z])aya(?![a-z])/i, orgs: ['cohere', 'cohereforai', 'coherelabs'] },
	{ id: 'xai', name: 'xAI', icon: 'xai', mono: true, names: /grok/i, orgs: ['xai', 'xaiorg'] },
	{ id: 'minimax', name: 'MiniMax', icon: 'minimax-color', names: /minimax/i, orgs: ['minimaxai', 'minimax'] },
	{ id: 'stepfun', name: 'StepFun', icon: 'stepfun-color', names: /(?<![a-z])step[-_ ]?\d/i, orgs: ['stepfunai', 'stepfun'] },
	{ id: 'internlm', name: 'Shanghai AI Lab', icon: 'internlm-color', names: /internlm|internvl|intern-?s1/i, orgs: ['internlm', 'opengvlab'] },
	{ id: 'yi', name: '01.AI', icon: 'yi', mono: true, names: /(?<![a-z])yi[-_ ]\d|(?<![a-z])yi(?![a-z])/i, orgs: ['01ai'] },
	{ id: 'bytedance', name: 'ByteDance', icon: 'bytedance-color', names: /seed[-_ ]?oss|doubao/i, orgs: ['bytedance', 'bytedanceseed'] },
	{ id: 'xiaomi', name: 'Xiaomi', icon: 'xiaomimimo', mono: true, names: /(?<![a-z])mimo(?![a-z])/i, orgs: ['xiaomi', 'xiaomimimo'] },
	{ id: 'nous', name: 'Nous Research', icon: 'nousresearch', mono: true, names: /hermes/i, orgs: ['nousresearch'] },
	{ id: 'anthropic', name: 'Anthropic', icon: 'anthropic', mono: true, names: /\bclaude\b/i, orgs: ['anthropic'] },
	{ id: 'ai21', name: 'AI21 Labs', icon: 'ai21', mono: true, names: /\bjamba\b/i, orgs: ['ai21', 'ai21labs'] },
	{ id: 'amazon', name: 'Amazon', icon: 'aws-color', names: /amazon[-_ ]nova/i, orgs: ['amazon', 'amazonscience', 'aws'] },
	{ id: 'apple', name: 'Apple', icon: 'apple', mono: true, names: /\bopenelm\b/i, orgs: ['apple'] },
	{ id: 'databricks', name: 'Databricks', icon: 'dbrx-color', names: /\bdbrx\b|dolly-v2/i, orgs: ['databricks', 'mosaicml'] },
	{ id: 'eleutherai', name: 'EleutherAI', icon: 'eleutherai', names: /pythia|\bgpt-neox\b|\bgpt-j-6b\b/i, orgs: ['eleutherai'] },
	{ id: 'stability', name: 'Stability AI', icon: 'stability-color', names: /stablelm|stable[-_ ](?:diffusion|beluga|code)/i, orgs: ['stabilityai'] },
	{ id: 'tii', name: 'Technology Innovation Institute', icon: 'tii-color', names: /\bfalcon[-_ ](?:\d|mamba|h1)/i, orgs: ['tii', 'tiiuae', 'technologyinnovationinstitute'] },
	{ id: 'baai', name: 'BAAI', icon: 'baai', mono: true, names: /\bbge[-_ ]\w/i, orgs: ['baai', 'beijingacademyofartificialintelligence'] },
	{ id: 'snowflake', name: 'Snowflake', icon: 'snowflake-color', names: /\barctic[-_ ](?:embed|instruct|snowflake)/i, orgs: ['snowflake', 'snowflakeai'] },
	{ id: 'together', name: 'Together AI', icon: 'together-color', names: /stripedhyena|redpajama/i, orgs: ['together', 'togetherai', 'togethercomputer'] },
	{ id: 'naver', name: 'NAVER', icon: 'naver', names: /hyperclova/i, orgs: ['naver', 'navercloud', 'hyperclovax'] },
	{ id: 'sakana', name: 'Sakana AI', icon: 'sakana-color', names: /evollm|tamallm/i, orgs: ['sakanaai'] },
	{ id: 'arcee', name: 'Arcee AI', icon: 'arcee-color', names: /arcee|trinity-(?:large|mini|nano)/i, orgs: ['arceeai', 'arcee'] },
	{ id: 'jina', name: 'Jina AI', icon: 'jina', mono: true, names: /jina[-_ ](?:embeddings|reranker|colbert|clip)/i, orgs: ['jinaai', 'jina'] },
	{ id: 'unsloth', name: 'Unsloth', icon: 'unsloth-color', orgs: ['unsloth', 'unslothai'], repoPacker: true }
];

const byOrg = new Map(vendors.flatMap((vendor) => vendor.orgs.map((org) => [org, vendor] as const)));

function orgKey(value: string): string {
	return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// The maker named first in a text: "DeepSeek R1 Distill Qwen3 8B" was made by DeepSeek.
function vendorInName(text: string): Vendor | undefined {
	let best: { vendor: Vendor; at: number } | undefined;
	for (const vendor of vendors) {
		const at = vendor.names ? text.search(vendor.names) : -1;
		if (at >= 0 && (!best || at < best.at)) best = { vendor, at };
	}
	return best?.vendor;
}

type VendorSource = Pick<LibraryModel, 'display_name' | 'path' | 'metadata'> & { org?: string };

// The maker of a model: the maker from the model card, the organization in the file, the owner of its repository,
// and then the words of its names. A repository of someone who only converts files (such as unsloth) says nothing,
// and the search goes on. The architecture is the last guess, and only when the model card named no other maker:
// many models of other makers use the llama architecture.
export function vendorOf(model: VendorSource): Vendor | undefined {
	const meta = model.metadata;
	const maker = meta?.maker ? byOrg.get(orgKey(meta.maker)) : undefined;
	if (maker && (!maker.repoPacker || meta?.source_relation === 'quantized')) return maker;
	if (meta?.maker && !maker && orgKey(meta.maker) !== orgKey(meta.repo_owner ?? '')) return undefined;
	const organization = meta?.organization ? byOrg.get(orgKey(meta.organization)) : undefined;
	if (organization && !organization.repoPacker) return organization;
	for (const org of [model.org, meta?.repo_owner, orgOf(model.path)]) {
		const found = org ? byOrg.get(orgKey(org)) : undefined;
		if (found && !found.repoPacker) return found;
	}
	const file = model.path.split(/[\\/]/).pop() ?? '';
	for (const text of [meta?.basename, meta?.name, file, model.display_name, meta?.maker ? undefined : meta?.architecture]) {
		const found = text ? vendorInName(text) : undefined;
		if (found) return found;
	}
	return undefined;
}

// The image of the maker that a download from Hugging Face saved next to the model, for a maker with no logo here.
export function makerImage(model: Pick<LibraryModel, 'id' | 'maker_image'>): string | undefined {
	return model.maker_image ? '/api/model-maker-image?model=' + encodeURIComponent(model.id) : undefined;
}

export function userImage(model: Pick<LibraryModel, 'id' | 'user_image'>): string | undefined {
	return model.user_image ? '/api/model-image?' + new URLSearchParams({ model: model.id, v: model.user_image }) : undefined;
}

// The name of the maker, for the tooltip of its logo or image.
export function makerName(model: VendorSource, vendor: Vendor | undefined): string | undefined {
	return vendor?.name ?? (model.metadata?.maker || undefined);
}

// The maker of a repository on Hugging Face, such as unsloth/Qwen4-35B-A3B-GGUF.
export function vendorOfRepo(repo: string): Vendor | undefined {
	const [owner = '', name = ''] = repo.split('/');
	const vendor = byOrg.get(orgKey(owner));
	return vendor && !vendor.repoPacker ? vendor : vendorInName(name);
}

export interface VendorGroup<T> {
	vendor?: Vendor;
	models: T[];
}

// Models of one maker next to each other. A group takes the place of its first model, and keeps the order inside.
export function groupByVendor<T extends VendorSource>(models: readonly T[]): VendorGroup<T>[] {
	const groups = new Map<string, VendorGroup<T>>();
	for (const model of models) {
		const vendor = vendorOf(model);
		const key = vendor?.id ?? '';
		const group = groups.get(key);
		if (group) group.models.push(model);
		else groups.set(key, { vendor, models: [model] });
	}
	// Models with no known maker come last, under "Other".
	return [...groups.values()].sort((a, b) => Number(!a.vendor) - Number(!b.vendor));
}
