// Model makers and their bundled marks. Asset sources are in licenses/vendor-marks.md.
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
	{ id: 'google', name: 'Google', icon: 'google-color', names: /gemma|gemini/i, orgs: ['google', 'googledeepmind', 'googleresearch', 'deepmind'] },
	{ id: 'meta', name: 'Meta', icon: 'meta-color', names: /(?<![a-z])(code)?llama(?!index)/i, orgs: ['meta', 'metallama', 'facebook', 'facebookresearch', 'metaai', 'metaair', 'fair'] },
	{ id: 'mistral', name: 'Mistral AI', icon: 'mistral-color', names: /mistral|mixtral|ministral|magistral|devstral|codestral|pixtral|voxtral/i, orgs: ['mistralai', 'mistral'] },
	{ id: 'deepseek', name: 'DeepSeek', icon: 'deepseek-color', names: /deepseek/i, orgs: ['deepseek', 'deepseekai'] },
	{ id: 'microsoft', name: 'Microsoft', icon: 'microsoft-color', names: /(?<![a-z])phi(?![a-z])|(?<![a-z])phi\d/i, orgs: ['microsoft', 'microsoftresearch', 'msr'] },
	{ id: 'openbmb', name: 'OpenBMB', icon: 'minicpm', names: /minicpm/i, orgs: ['openbmb'] },
	{ id: 'liquid', name: 'Liquid AI', icon: 'liquid', mono: true, names: /(?<![a-z])lfm/i, orgs: ['liquidai', 'liquid'] },
	{ id: 'inclusionai', name: 'inclusionAI', icon: 'ling-color', names: /(?<![a-z])(ling|ring|ming)(?![a-z])/i, orgs: ['inclusionai'] },
	{ id: 'smartiai', name: 'SmartiAI', icon: 'smartiai', names: /smarti(?:lm|ai|(?![a-z]))/i, orgs: ['smartiai', 'smarti'] },
	{ id: 'dicta', name: 'Dicta', icon: 'dicta', names: /dictalm/i, orgs: ['dicta', 'dictail'] },
	{ id: 'openai', name: 'OpenAI', icon: 'openai', mono: true, names: /gpt[-_ ]?oss|\bwhisper\b|\bdall[-_ ]?e\b/i, orgs: ['openai'] },
	{ id: 'ibm', name: 'IBM', icon: 'ibm', mono: true, names: /granite/i, orgs: ['ibm', 'ibmgranite', 'ibmresearch'] },
	{ id: 'nvidia', name: 'NVIDIA', icon: 'nvidia-color', names: /nemotron|(?<![a-z])nvidia/i, orgs: ['nvidia'] },
	{ id: 'huggingface', name: 'Hugging Face', icon: 'huggingface-color', names: /smollm|smolvlm|\bidefics/i, orgs: ['huggingface', 'huggingfacetb', 'huggingfacem4', 'huggingfaceh4'] },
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
	{ id: 'baai', name: 'BAAI', icon: 'baai', mono: true, names: /\bbge[-_ ]\w|\bemu3\b/i, orgs: ['baai', 'beijingacademyofartificialintelligence'] },
	{ id: 'snowflake', name: 'Snowflake', icon: 'snowflake-color', names: /\barctic[-_ ](?:embed|instruct|snowflake)/i, orgs: ['snowflake', 'snowflakeai'] },
	{ id: 'together', name: 'Together AI', icon: 'together-color', names: /stripedhyena|redpajama/i, orgs: ['together', 'togetherai', 'togethercomputer'] },
	{ id: 'naver', name: 'NAVER', icon: 'naver', names: /hyperclova/i, orgs: ['naver', 'navercloud', 'hyperclovax'] },
	{ id: 'sakana', name: 'Sakana AI', icon: 'sakana-color', names: /evollm|tamallm/i, orgs: ['sakanaai'] },
	{ id: 'arcee', name: 'Arcee AI', icon: 'arcee-color', names: /arcee|trinity-(?:large|mini|nano)/i, orgs: ['arceeai', 'arcee'] },
	{ id: 'jina', name: 'Jina AI', icon: 'jina', mono: true, names: /jina[-_ ](?:embeddings|reranker|colbert|clip)/i, orgs: ['jinaai', 'jina'] },
	{ id: 'thinkingmachines', name: 'Thinking Machines Lab', icon: 'thinkingmachines', names: /(?<![a-z])inkling(?![a-z])/i, orgs: ['thinkingmachines', 'thinkingmachineslab', 'thinkingmachineslabinc', 'thinkingmachinesai', 'inkling'] },
	{ id: 'adept', name: 'Adept', icon: 'adept', names: /\bfuyu[-_ ]?8b\b/i, orgs: ['adept', 'adeptai'] },
	{ id: 'adobe', name: 'Adobe', icon: 'adobefirefly-color', names: /\b(?:adobe[-_ ]firefly|adobe[-_ ]dmd)\b/i, orgs: ['adobe', 'adoberesearch', 'adobefirefly'] },
	{ id: 'alephalpha', name: 'Aleph Alpha', icon: 'alephalpha', mono: true, names: /\bluminous[-_ ](?:base|extended|supreme)\b/i, orgs: ['alephalpha'] },
	{ id: 'amd', name: 'AMD', icon: 'amd', names: /\bamd[-_ ](?:olmo|llama)\b/i, orgs: ['amd', 'amdresearch'] },
	{ id: 'assemblyai', name: 'AssemblyAI', icon: 'assemblyai-color', names: /\bslam[-_ ]?[12]\b/i, orgs: ['assemblyai'] },
	{ id: 'baichuan', name: 'Baichuan AI', icon: 'baichuan-color', names: /baichuan/i, orgs: ['baichuan', 'baichuanai', 'baichuaninc'] },
	{ id: 'bfl', name: 'Black Forest Labs', icon: 'bfl', mono: true, names: /(?<![a-z])flux[. _-]?[12](?![a-z])/i, orgs: ['blackforestlabs', 'bfl'] },
	{ id: 'bilibili', name: 'Bilibili Index Team', icon: 'bilibiliindex', mono: true, names: /\bindex[-_ ](?:1\.9|tts)/i, orgs: ['bilibili', 'bilibiliindex', 'indexteam', 'indextts'] },
	{ id: 'cerebras', name: 'Cerebras', icon: 'cerebras-color', names: /cerebras[-_ ]gpt/i, orgs: ['cerebras', 'cerebrassystems'] },
	{ id: 'coqui', name: 'Coqui', icon: 'coqui-color', names: /\bxtts\b/i, orgs: ['coqui', 'coquiai'] },
	{ id: 'core42', name: 'Core42', icon: 'core42', names: /\bjais(?=[-_. ]|\d|$)/i, orgs: ['core42', 'g42', 'inceptionai'] },
	{ id: 'decart', name: 'Decart', icon: 'decart-color', names: /\b(?:lucy[-_ ](?:edit|[0-9])|oasis[-_ ](?:[0-9]|base))\b/i, orgs: ['decart', 'decartai'] },
	{ id: 'deepcogito', name: 'Deep Cogito', icon: 'deepcogito-color', names: /\bcogito\b/i, orgs: ['deepcogito', 'cogitoai'] },
	{ id: 'dolphin', name: 'Cognitive Computations', icon: 'dolphin', mono: true, names: /\bdolphin(?=[-_. ]|\d|$)/i, orgs: ['cognitivecomputations', 'dphnai'] },
	{ id: 'elevenlabs', name: 'ElevenLabs', icon: 'elevenlabs', mono: true, names: /\beleven[-_ ](?:flash|turbo|multilingual|v3)\b/i, orgs: ['elevenlabs', 'elevenlabsio'] },
	{ id: 'essentialai', name: 'Essential AI', icon: 'essentialai-color', names: /\brnj(?:[-_ ]?\d|$)/i, orgs: ['essentialai'] },
	{ id: 'fishaudio', name: 'Fish Audio', icon: 'fishaudio', mono: true, names: /\bfish[-_ ](?:speech|audio)\b|\bopenaudio[-_ ]s1\b/i, orgs: ['fishaudio', 'openaudio'] },
	{ id: 'huawei', name: 'Huawei Noah’s Ark Lab', icon: 'huawei-color', names: /\b(?:pangu[-_ ](?:alpha|ultra|pro)|tinybert)\b/i, orgs: ['huawei', 'huaweinoah', 'noahsarklab', 'huaweinoahsarklab', 'pangu'] },
	{ id: 'ideogram', name: 'Ideogram', icon: 'ideogram', mono: true, names: /\bideogram\b/i, orgs: ['ideogram', 'ideogramai'] },
	{ id: 'iflytek', name: 'iFLYTEK', icon: 'spark-color', names: /sparkdesk|\bspark[-_ ](?:x1|lite|max|ultra)/i, orgs: ['iflytek', 'iflytekai', 'iflytekcloud', 'iflytekspark', 'xfyun'] },
	{ id: 'inception', name: 'Inception Labs', icon: 'inception', mono: true, names: /\bmercury[-_ ](?:coder|edit|\d)/i, orgs: ['inceptionlabs'] },
	{ id: 'inflection', name: 'Inflection AI', icon: 'inflection', mono: true, names: /\binflection[-_ ]?\d/i, orgs: ['inflection', 'inflectionai'] },
	{ id: 'intel', name: 'Intel', icon: 'intel', names: /\bneural[-_ ]chat\b/i, orgs: ['intel', 'intellabs', 'intelresearch'] },
	{ id: 'kuaishou', name: 'Kuaishou', icon: 'kling-color', names: /\b(?:kling|kolors|kwaikat|kwai[-_ ]kat)\b/i, orgs: ['kuaishou', 'kwai', 'kwaikolors', 'kwaivgi', 'kwaikat', 'kwaipilot', 'klingai'] },
	{ id: 'lightricks', name: 'Lightricks', icon: 'lightricks', mono: true, names: /\bltx[-_ ](?:video|\d)/i, orgs: ['lightricks'] },
	{ id: 'lighton', name: 'LightOn', icon: 'lighton', names: /\b(?:alfred[-_ ]40b|colpali|lightonocr)\b/i, orgs: ['lighton', 'lightonai'] },
	{ id: 'llava', name: 'LLaVA', icon: 'llava-color', names: /\bllava\b/i, orgs: ['llava', 'llavavl', 'llavanext', 'liuhaotian', 'lmmslab'] },
	{ id: 'meituan', name: 'Meituan', icon: 'longcat-color', names: /longcat/i, orgs: ['meituan', 'meituanlongcat', 'longcat'] },
	{ id: 'mediatek', name: 'MediaTek Research', icon: 'mediatek', names: /\bbreeze[-_ ]?(?:7b|2)\b/i, orgs: ['mediatek', 'mediatekresearch'] },
	{ id: 'myshell', name: 'MyShell', icon: 'myshell-color', names: /\b(?:openvoice|melo[-_ ]?tts)\b/i, orgs: ['myshell', 'myshellai'] },
	{ id: 'openchat', name: 'OpenChat', icon: 'openchat-color', names: /\bopenchat/i, orgs: ['openchat'] },
	{ id: 'perceptron', name: 'Perceptron', icon: 'perceptron', mono: true, orgs: ['perceptronai', 'perceptron'] },
	{ id: 'perplexity', name: 'Perplexity', icon: 'perplexity-color', names: /\b(?:pplx|sonar[-_ ](?:pro|reasoning|deep[-_ ]research))\b/i, orgs: ['perplexity', 'perplexityai'] },
	{ id: 'phind', name: 'Phind', icon: 'phind', mono: true, names: /\bphind\b/i, orgs: ['phind'] },
	{ id: 'poolside', name: 'Poolside', icon: 'poolside-color', orgs: ['poolside', 'poolsideai'] },
	{ id: 'prunaai', name: 'Pruna AI', icon: 'prunaai-color', names: /\bp[-_ ]image\b/i, orgs: ['prunaai'], repoPacker: true },
	{ id: 'qualcomm', name: 'Qualcomm AI Research', icon: 'qualcomm', orgs: ['qualcomm', 'qualcommresearch', 'qualcommairesearch'] },
	{ id: 'recraft', name: 'Recraft', icon: 'recraft', mono: true, names: /\brecraft(?=[-_ ]|\d|$)/i, orgs: ['recraft', 'recraftai'] },
	{ id: 'reka', name: 'Reka AI', icon: 'reka', mono: true, names: /\breka[-_ ](?:core|flash|edge|vision)\b/i, orgs: ['reka', 'rekaai', 'rekailabs'] },
	{ id: 'replit', name: 'Replit', icon: 'replit-color', names: /\breplit[-_ ]code/i, orgs: ['replit'] },
	{ id: 'runway', name: 'Runway', icon: 'runway', mono: true, names: /\brunway[-_ ]gen/i, orgs: ['runway', 'runwayml', 'runwayresearch'] },
	{ id: 'rwkv', name: 'RWKV', icon: 'rwkv-color', names: /rwkv/i, orgs: ['rwkv', 'rwkvorg', 'rwkvcommunity', 'blinkdl', 'recursalai'] },
	{ id: 'sambanova', name: 'SambaNova Systems', icon: 'sambanova-color', names: /\bsambalingo\b/i, orgs: ['sambanova', 'sambanovasystems'] },
	{ id: 'sensenova', name: 'SenseTime', icon: 'sensenova-color', names: /sensenova|\bsensechat\b/i, orgs: ['sensenova', 'sensetime', 'opensensetime'] },
	{ id: 'skywork', name: 'Skywork AI', icon: 'skywork-color', names: /skywork|tiangong/i, orgs: ['skywork', 'skyworkai', 'tiangong'] },
	{ id: 'sony', name: 'Sony', icon: 'sony', orgs: ['sony', 'sonyresearch', 'sonyai'] },
	{ id: 'upstage', name: 'Upstage', icon: 'upstage-color', names: /\bsolar[-_ ](?:pro|mini|[\d.]+b)\b/i, orgs: ['upstage', 'upstageai'] },
	{ id: 'voyageai', name: 'Voyage AI', icon: 'voyage-color', names: /\bvoyage[-_ ](?:code|finance|law|multilingual|\d)/i, orgs: ['voyage', 'voyageai'] },
	{ id: 'yandex', name: 'Yandex', icon: 'yandex', mono: true, names: /yandexgpt|\byalm\b/i, orgs: ['yandex', 'yandexresearch'] },
	{ id: 'ai-forever', name: 'AI Forever', icon: 'ai-forever', names: /\b(?:rugpt|gigachat|kandinsky)[0-9.]*/i, orgs: ['aiforever', 'sber', 'sberai', 'sberbankai'] },
	{ id: 'bigcode', name: 'BigCode', icon: 'bigcode', names: /\b(?:starcoder[2]?|santacoder)\b/i, orgs: ['bigcode', 'bigcodeproject'] },
	{ id: 'bigscience', name: 'BigScience', icon: 'bigscience', names: /\bbloom(?:z|[-_ ]\d|$)|\bt0(?:pp|p)?\b/i, orgs: ['bigscience', 'bigscienceworkshop'] },
	{ id: 'carperai', name: 'CarperAI', icon: 'carperai', orgs: ['carperai'] },
	{ id: 'cmulti', name: 'Carnegie Mellon Language Technologies Institute', icon: 'cmulti', orgs: ['cmulti', 'carnegiemellonlanguagetechnologiesinstitute'] },
	{ id: 'deci', name: 'Deci AI', icon: 'deci', names: /\bdecilm\b/i, orgs: ['deci', 'deciai'] },
	{ id: 'epfl', name: 'EPFL LLM Team', icon: 'epfl', orgs: ['epfl', 'epflllm'] },
	{ id: 'h2oai', name: 'H2O.ai', icon: 'h2oai', names: /h2ogpt|\bdanube[-_ ]?\d/i, orgs: ['h2oai'] },
	{ id: 'hkunlp', name: 'University of Hong Kong NLP Group', icon: 'hkunlp', names: /\binstructor[-_ ](?:base|large|xl)\b/i, orgs: ['hkunlp', 'universityofhongkongnlpgroup'] },
	{ id: 'ai4bharat', name: 'AI4Bharat', icon: 'ai4bharat', names: /\b(?:airavata|indictrans2|indicbert|indicbart)\b/i, orgs: ['ai4bharat'] },
	{ id: 'laion', name: 'LAION', icon: 'laion', orgs: ['laion', 'laionev'] },
	{ id: 'lmsys', name: 'LMSYS', icon: 'lmsys', names: /\b(?:vicuna|longchat|fastchat[-_ ]t5)\b/i, orgs: ['lmsys', 'largemodelsystemsorganization'] },
	{ id: 'map', name: 'Multimodal Art Projection', icon: 'map', names: /\bmert[-_ ]v\d/i, orgs: ['map', 'multimodalartprojection'] },
	{ id: 'mbzuai', name: 'MBZUAI', icon: 'mbzuai', names: /\b(?:llm360|k2[-_ ]think)\b/i, orgs: ['mbzuai', 'mbzuaiifm', 'ifmmbzuai', 'llm360', 'instituteoffoundationmodels'] },
	{ id: 'mcgillnlp', name: 'McGill NLP Group', icon: 'mcgillnlp', orgs: ['mcgillnlp', 'mcgillnlpgroup'] },
	{ id: 'mit-han-lab', name: 'MIT HAN Lab', icon: 'mit-han-lab', names: /\b(?:vila[-_ ]?[0-9]|nvila|llm[-_ ]pruner)\b/i, orgs: ['mithanlab', 'hanlab'] },
	{ id: 'openassistant', name: 'OpenAssistant', icon: 'openassistant', names: /\bopen[-_ ]?assistant\b|\boa[-_ ]sst/i, orgs: ['openassistant', 'oasst'] },
	{ id: 'opencoder', name: 'OpenCoder', icon: 'opencoder', names: /\bopencoder\b/i, orgs: ['opencoderllm', 'opencoder', 'infly'] },
	{ id: 'openpipe', name: 'OpenPipe', icon: 'openpipe', names: /\bopenpipe[-_ ](?:art|llm)\b/i, orgs: ['openpipe', 'openpipeai'] },
	{ id: 'opendatalab', name: 'OpenDataLab', icon: 'opendatalab', names: /\b(?:mineru[0-9.]*|docstructbench)\b/i, orgs: ['opendatalab'] },
	{ id: 'openthoughts', name: 'OpenThoughts', icon: 'openthoughts', names: /\bopenthinker/i, orgs: ['openthoughts'] },
	{ id: 'orionstarai', name: 'OrionStarAI', icon: 'orionstarai', names: /\borion[-_ ]14b\b/i, orgs: ['orionstar', 'orionstarai'] },
	{ id: 'pleias', name: 'PleIAs', icon: 'pleias', names: /\bpleias\b/i, orgs: ['pleias'] },
	{ id: 'primeintellect', name: 'Prime Intellect', icon: 'primeintellect', names: /\bintellect[-_ ]?\d/i, orgs: ['primeintellect', 'primeintellectai'] },
	{ id: 'rakuten', name: 'Rakuten', icon: 'rakuten', names: /\brakuten[-_ ](?:ai|instruct)\b/i, orgs: ['rakuten', 'rakutenai', 'rakutengroup'] },
	{ id: 'salesforce', name: 'Salesforce AI Research', icon: 'salesforce', names: /\b(?:codegen[0-9.]*|blip[-_ ]?2|instructblip|moirai|xgen[-_ ](?:mm|7b))\b/i, orgs: ['salesforce', 'salesforceai', 'salesforceairesearch', 'salesforceresearch'] },
	{ id: 'samsung', name: 'Samsung AI Lab', icon: 'samsung', names: /\bsamsung[-_ ]gauss\b/i, orgs: ['samsung', 'samsungai', 'samsungsailmontreal', 'samsungresearch', 'samsungailab'] },
	{ id: 'sarvam', name: 'Sarvam AI', icon: 'sarvam', names: /\b(?:sarvam|openhathi)\b/i, orgs: ['sarvam', 'sarvamai'] },
	{ id: 'servicenow', name: 'ServiceNow Research', icon: 'servicenow', names: /\b(?:apriel|agentlab)\b/i, orgs: ['servicenow', 'servicenowresearch', 'servicenowai'] },
	{ id: 'stanford-crfm', name: 'Stanford CRFM', icon: 'stanford-crfm', names: /\bstanford[-_ ]alpaca\b/i, orgs: ['stanford', 'stanfordcrfm', 'stanfordhai'] },
	{ id: 'berkeley-nest', name: 'Berkeley NEST', icon: 'berkeley-nest', orgs: ['berkeleynest'] },
	{ id: 'chandar-lab', name: 'Chandar Research Lab', icon: 'chandar-lab', names: /\bneo[-_ ]?bert\b/i, orgs: ['chandarlab', 'chandarresearchlab'] },
	{ id: 'princeton-nlp', name: 'Princeton NLP Group', icon: 'princeton-nlp', names: /\bsheared[-_ ]llama\b|\bsimcse\b/i, orgs: ['princetonnlp', 'princetonnlpgroup'] },
	{ id: 'swiss-ai', name: 'Swiss AI Initiative', icon: 'swiss-ai', names: /\bapertus\b/i, orgs: ['swissai', 'swissaiinitiative'] },
	{ id: 'thu-keg', name: 'Tsinghua University KEG', icon: 'thu-keg', names: /\b(?:cogagent|cogvlm)\b/i, orgs: ['thukeg', 'tsinghuakeg', 'tsinghuauniversitykeg'] },
	{ id: 'tiger-lab', name: 'TIGER Lab', icon: 'tiger-lab', names: /\bmantis[-_ ]8b\b/i, orgs: ['tigerlab'] },
	{ id: 'writer', name: 'Writer', icon: 'writer', names: /\bpalmyra\b/i, orgs: ['writer', 'writerai'] },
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
// A model that was made out of another one (such as SmartiLM, out of Gemma) is not a model of that maker: the card names there
// who made the first model, so it only answers when nothing about the model itself does.
export function vendorOf(model: VendorSource): Vendor | undefined {
	const meta = model.metadata;
	const maker = meta?.maker ? byOrg.get(orgKey(meta.maker)) : undefined;
	const derived = meta?.source_relation !== undefined && meta.source_relation !== 'quantized';
	if (!derived) {
		if (maker && (!maker.repoPacker || meta?.source_relation === 'quantized')) return maker;
		if (meta?.maker && !maker && orgKey(meta.maker) !== orgKey(meta.repo_owner ?? '')) return undefined;
	}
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
	return derived && !maker?.repoPacker ? maker : undefined;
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
