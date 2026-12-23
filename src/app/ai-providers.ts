/**
 * The AI providers a user can pick. Kept free of app imports: vite.config.ts builds the
 * Content-Security-Policy's allowed hosts from this list.
 *
 * Only providers that accept calls straight from a browser belong here, because keys are never
 * sent through a server of ours. OpenRouter covers the ones that refuse (see `via`).
 */
interface Provider {
  label: string;
  group: 'Popular' | 'More providers' | 'On this computer';
  about: string;
  /** The provider's main general model, used until the user types another in the Model box. */
  model: string;
  /** Everything except Anthropic speaks the OpenAI chat format under this address. */
  url: string;
  keyUrl: string;
  /** Other words people may search for. */
  keywords: string[];
  /** Model makers reached through this provider: finding one says so. */
  via?: string[];
}

export const AI_PROVIDERS = {
  anthropic: {
    label: 'Anthropic (Claude)',
    group: 'Popular',
    about: 'Claude Opus, Sonnet and Haiku',
    model: 'claude-opus-5-6',
    url: 'https://api.anthropic.com/v1',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keywords: ['haiku', 'sonnet', 'opus', 'fable'],
  },
  openai: {
    label: 'OpenAI',
    group: 'Popular',
    about: 'The GPT models behind ChatGPT',
    model: 'gpt-6.2-sol',
    url: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    keywords: ['chatgpt', 'gpt'],
  },
  gemini: {
    label: 'Google Gemini',
    group: 'Popular',
    about: 'Gemini Flash and Pro',
    model: 'gemini-flash-latest',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    keywords: ['gemma', 'ai studio'],
  },
  openrouter: {
    label: 'OpenRouter',
    group: 'Popular',
    about: 'Hundreds of models from most AI companies, one key',
    model: 'openrouter/auto',
    url: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    keywords: ['all models', 'free'],
    via: [
      'Amazon Nova',
      'Baidu ERNIE',
      'ByteDance Seed',
      'Cohere Command',
      'IBM Granite',
      'Kimi (Moonshot)',
      'Liquid',
      'Meta Llama',
      'Microsoft Phi',
      'MiniMax',
      'NVIDIA Nemotron',
      'Perplexity Sonar',
      'Qwen (Alibaba)',
      'Reka',
      'StepFun',
      'Tencent Hunyuan',
      'Upstage Solar',
      'Xiaomi MiMo',
      'Z.ai GLM (Zhipu)',
    ],
  },
  cerebras: {
    label: 'Cerebras',
    group: 'More providers',
    about: 'Very fast open models',
    model: 'gpt-oss-120b',
    url: 'https://api.cerebras.ai/v1',
    keyUrl: 'https://cloud.cerebras.ai',
    keywords: ['gpt-oss', 'fast'],
  },
  deepseek: {
    label: 'DeepSeek',
    group: 'More providers',
    about: 'DeepSeek Flash and Pro',
    model: 'deepseek-flash',
    url: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keywords: [],
  },
  fireworks: {
    label: 'Fireworks AI',
    group: 'More providers',
    about: 'Hosted open models',
    model: 'accounts/fireworks/models/glm-5p3',
    url: 'https://api.fireworks.ai/inference/v1',
    keyUrl: 'https://app.fireworks.ai',
    keywords: ['open models'],
  },
  groq: {
    label: 'Groq',
    group: 'More providers',
    about: 'Very fast open models',
    model: 'openai/gpt-oss-120b',
    url: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    keywords: ['gpt-oss', 'fast'],
  },
  mistral: {
    label: 'Mistral AI',
    group: 'More providers',
    about: 'Mistral Small, Medium and Large',
    model: 'mistral-large-latest',
    url: 'https://api.mistral.ai/v1',
    keyUrl: 'https://console.mistral.ai',
    keywords: ['magistral', 'ministral', 'codestral', 'le chat'],
  },
  together: {
    label: 'Together AI',
    group: 'More providers',
    about: 'Hosted open models',
    model: 'zai-org/GLM-5.3',
    url: 'https://api.together.ai/v1',
    keyUrl: 'https://api.together.ai',
    keywords: ['open models'],
  },
  xai: {
    label: 'xAI (Grok)',
    group: 'More providers',
    about: 'The Grok models',
    model: 'grok-4.7',
    url: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai',
    keywords: ['twitter'],
  },
  local: {
    label: 'Private: a model on this computer',
    group: 'On this computer',
    about: 'Free and offline: Ollama, LM Studio, llama.cpp, Jan, vLLM',
    model: '',
    url: '',
    keyUrl: '',
    keywords: ['local', 'self-hosted'],
  },
} satisfies Record<string, Provider>;

export type AiProvider = keyof typeof AI_PROVIDERS;

export const AI_PROVIDER_IDS = Object.keys(AI_PROVIDERS) as AiProvider[];

export const providerInfo = (id: AiProvider): Provider => AI_PROVIDERS[id];

/** The hosts the app may call for AI, for the Content-Security-Policy. */
export const AI_HOSTS = AI_PROVIDER_IDS.map((id) => providerInfo(id).url)
  .filter(Boolean)
  .map((url) => new URL(url).origin);

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Providers matching a search: by name first, then by what they offer. */
export function searchProviders(query: string): { id: AiProvider; via?: string }[] {
  const q = plain(query);
  if (!q) return query.trim() ? [] : AI_PROVIDER_IDS.map((id) => ({ id }));
  const byName: { id: AiProvider }[] = [];
  const byOffer: { id: AiProvider; via?: string }[] = [];
  for (const id of AI_PROVIDER_IDS) {
    const p = providerInfo(id);
    const via = p.via?.find((v) => plain(v).includes(q));
    if (plain(p.label).includes(q)) byName.push({ id });
    else if (via) byOffer.push({ id, via });
    else if ([p.about, ...p.keywords].some((k) => plain(k).includes(q))) byOffer.push({ id });
  }
  return [...byName, ...byOffer];
}
