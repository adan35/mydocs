import { create } from 'zustand';
import { api, cloudAvailable, refreshAccount, useAccount } from './cloud';
import { AI_PROVIDER_IDS, providerInfo, type AiProvider } from './ai-providers';
import { prefs } from './prefs';

/** Ollama's address. Any server that speaks the OpenAI chat format works (LM Studio, llama.cpp). */
export const DEFAULT_LOCAL_URL = 'http://localhost:11434/v1';

export interface AiSettings {
  provider: AiProvider;
  /** Empty uses the provider's default model. */
  model: string;
  /** The user's own API key. It stays on this device and is only ever sent to the provider. */
  key: string;
  /** The key and model of every other provider, so switching never sends a key to the wrong one. */
  saved: Partial<Record<AiProvider, { key: string; model: string }>>;
  /** Private mode: where the model server runs. Nothing is sent anywhere else. */
  baseUrl: string;
}

export interface AiRequest {
  system?: string;
  /** `images` are data URLs of pictures that go with the text. */
  messages: { role: 'user' | 'assistant'; content: string; images?: string[] }[];
  maxTokens?: number;
}

const KEY = 'mydoc:ai';

/** Reads saved settings, including those from before each provider had its own key. */
export function loadAiSettings(raw: Partial<AiSettings>): AiSettings {
  const s: AiSettings = {
    provider: 'anthropic',
    model: '',
    key: '',
    baseUrl: DEFAULT_LOCAL_URL,
    saved: {},
    ...raw,
  };
  if (!AI_PROVIDER_IDS.includes(s.provider))
    return { ...s, provider: 'anthropic', key: '', model: '' };
  // Private mode used to keep the cloud provider's key in the same place.
  if (s.provider === 'local' && s.key) {
    const owner = s.key.trim().startsWith('sk-ant-') ? 'anthropic' : 'openai';
    s.saved = { [owner]: { key: s.key, model: '' }, ...s.saved };
    s.key = '';
  }
  return s;
}

export const useAiSettings = create<AiSettings & { update(p: Partial<AiSettings>): void }>(
  (set, get) => ({
    ...loadAiSettings(prefs.get<Partial<AiSettings>>(KEY, {})),
    update(p) {
      const old = get();
      if (p.provider && p.provider !== old.provider) {
        const saved: AiSettings['saved'] = {
          ...old.saved,
          [old.provider]: { key: old.key, model: old.model },
        };
        const next = saved[p.provider];
        // The active key lives in one place only, so clearing it really deletes it.
        delete saved[p.provider];
        set({ key: '', model: '', ...next, saved });
      }
      set(p);
      const { provider, model, key, baseUrl, saved } = get();
      prefs.set(KEY, { provider, model, key, baseUrl, saved });
    },
  }),
);

export class AiError extends Error {}

export interface AiOptions {
  signal?: AbortSignal;
  /** Gets the text as it arrives. The shared key returns the whole text at once. */
  onText?(chunk: string): void;
}

/** Some reasoning models answer in parts (thinking, then text) instead of one string. */
type Content = string | { text?: string }[] | null | undefined;
const textOf = (c: Content) =>
  Array.isArray(c) ? c.map((part) => part.text ?? '').join('') : (c ?? '');

/** Reads a provider's server-sent events and passes each piece of text on. */
async function readStream(
  res: Response,
  provider: AiProvider,
  onText: (chunk: string) => void,
): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let buffer = '';
  let all = '';
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let ev: {
      type?: string;
      delta?: { text?: string };
      choices?: { delta?: { content?: Content } }[];
      error?: { message?: string };
    };
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.error) throw new AiError(ev.error.message ?? 'The AI provider returned an error.');
    const chunk =
      provider === 'anthropic'
        ? ev.type === 'content_block_delta'
          ? (ev.delta?.text ?? '')
          : ''
        : textOf(ev.choices?.[0]?.delta?.content);
    if (chunk) {
      all += chunk;
      onText(chunk);
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    lines.forEach(handle);
  }
  handle(buffer);
  return all;
}

/**
 * Reasoning models print their thinking between <think> tags; it is not part of the answer.
 * Works on text that arrives in pieces: push each piece, then call end().
 */
export function thinkFilter() {
  let hidden = false;
  let held = '';
  return {
    push(chunk: string): string {
      let s = held + chunk;
      held = '';
      let out = '';
      for (;;) {
        const tag = hidden ? '</think>' : '<think>';
        const i = s.indexOf(tag);
        if (i >= 0) {
          if (!hidden) out += s.slice(0, i);
          s = s.slice(i + tag.length);
          hidden = !hidden;
          continue;
        }
        // The end of this piece may be the start of a tag that the next piece finishes.
        let k = Math.min(tag.length - 1, s.length);
        while (k > 0 && !tag.startsWith(s.slice(s.length - k))) k--;
        if (!hidden) out += s.slice(0, s.length - k);
        held = s.slice(s.length - k);
        return out;
      }
    },
    end: () => (hidden ? '' : held),
  };
}

/** Messages as the provider wants them: pictures turn the text into a list of parts. */
function wireMessages(messages: AiRequest['messages'], provider: AiProvider) {
  return messages.map(({ role, content, images }) =>
    images?.length
      ? {
          role,
          content: [
            ...images.map((url) => {
              if (provider !== 'anthropic') return { type: 'image_url', image_url: { url } };
              const [head = '', data] = url.split(',');
              const media_type = head.slice('data:'.length).split(';')[0];
              return { type: 'image', source: { type: 'base64', media_type, data } };
            }),
            { type: 'text', text: content },
          ],
        }
      : { role, content },
  );
}

const localUrl = (base: string) => base.trim().replace(/\/+$/, '') || DEFAULT_LOCAL_URL;

/** Room for hidden reasoning, which today's models count as part of the answer's length. */
const THINKING_TOKENS = 8192;

interface Reply {
  error?: { message?: string } | string;
  message?: unknown;
  content?: { text?: string }[];
  choices?: { message?: { content?: Content } }[];
}

function authHeaders(provider: AiProvider, key: string): Record<string, string> {
  // A local server needs no key, and the key saved for a cloud provider is never sent to it.
  if (provider === 'local') return {};
  if (provider !== 'anthropic') return { authorization: `Bearer ${key.trim()}` };
  return {
    'x-api-key': key.trim(),
    'anthropic-version': '2023-06-01',
    // Required by Anthropic for calls made from a browser with the user's own key.
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

/** The models the chosen provider offers, for suggestions. Empty when it can't say. */
export async function listModels(signal?: AbortSignal): Promise<string[]> {
  const { provider, key, baseUrl } = useAiSettings.getState();
  if (provider !== 'local' && !key.trim()) return [];
  try {
    const base = provider === 'local' ? localUrl(baseUrl) : providerInfo(provider).url;
    const res = await fetch(`${base}/models${provider === 'anthropic' ? '?limit=1000' : ''}`, {
      headers: authHeaders(provider, key),
      signal,
    });
    const body = (await res.json()) as { data?: { id: string }[] } | { id: string }[];
    const list = Array.isArray(body) ? body : (body.data ?? []);
    // Gemini lists "models/name"; both forms work, the short one is easier to read.
    return list.map((m) => m.id.replace(/^models\//, '')).sort();
  } catch {
    return [];
  }
}

/** Where a request would be paid for, for showing the user. */
export function aiSource(): 'local' | 'own-key' | 'default-key' | 'sign-in' | 'none' {
  const { provider, model } = useAiSettings.getState();
  // Private mode never falls back to a key or the shared allowance.
  if (provider === 'local') return model.trim() ? 'local' : 'none';
  if (useAiSettings.getState().key.trim()) return 'own-key';
  if (!cloudAvailable) return 'none';
  const { user, ai } = useAccount.getState();
  if (!user) return 'sign-in';
  return ai?.defaultKey ? 'default-key' : 'none';
}

/**
 * Runs one AI request: with the user's own key straight to their provider, otherwise
 * through the owner's default key (signed-in users, limited tokens per month).
 */
export async function complete(
  req: AiRequest,
  opts: AiOptions = {},
): Promise<{ text: string; via: 'local' | 'own-key' | 'default-key' }> {
  const { provider, model, key, baseUrl } = useAiSettings.getState();
  const maxTokens = Math.min(4096, Math.max(1, req.maxTokens ?? 1024));
  const local = provider === 'local';
  if (local && !model.trim())
    throw new AiError('Choose the model your local server should use in Settings.');
  if (local || key.trim()) {
    const info = providerInfo(provider);
    const m = model.trim() || info.model;
    const stream = !!opts.onText;
    const call = () =>
      provider === 'anthropic'
        ? fetch(`${info.url}/messages`, {
            method: 'POST',
            signal: opts.signal,
            headers: { ...authHeaders(provider, key), 'content-type': 'application/json' },
            body: JSON.stringify({
              model: m,
              max_tokens: maxTokens + THINKING_TOKENS,
              ...(stream ? { stream } : {}),
              ...(req.system ? { system: req.system } : {}),
              messages: wireMessages(req.messages, provider),
            }),
          })
        : fetch(`${local ? localUrl(baseUrl) : info.url}/chat/completions`, {
            method: 'POST',
            signal: opts.signal,
            headers: { ...authHeaders(provider, key), 'content-type': 'application/json' },
            body: JSON.stringify({
              model: m,
              ...(provider === 'openai'
                ? { max_completion_tokens: maxTokens + THINKING_TOKENS }
                : { max_tokens: local ? maxTokens : maxTokens + THINKING_TOKENS }),
              ...(stream ? { stream } : {}),
              messages: [
                ...(req.system ? [{ role: 'system', content: req.system }] : []),
                ...wireMessages(req.messages, provider),
              ],
            }),
          });
    let res: Response;
    try {
      res = await call();
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      throw new AiError(
        local
          ? `Could not reach the model server at ${localUrl(baseUrl)}. Is it running, and does it allow this site? (Ollama: set OLLAMA_ORIGINS.)`
          : `Could not reach ${info.label}. Check your connection. If other providers work, ${info.label} may be refusing calls from a browser.`,
      );
    }
    const via = local ? 'local' : 'own-key';
    // Open models may print their thinking; Anthropic and OpenAI never do.
    const thinks = provider !== 'anthropic' && provider !== 'openai';
    if (stream && res.ok) {
      if (!thinks) return { text: await readStream(res, provider, opts.onText!), via };
      const think = thinkFilter();
      let text = '';
      const show = (t: string) => {
        if (!t) return;
        text += t;
        opts.onText!(t);
      };
      await readStream(res, provider, (c) => show(think.push(c)));
      show(think.end());
      return { text: text.trimStart(), via };
    }
    const raw = (await res.json().catch(() => null)) as Reply | Reply[] | null;
    // Google wraps its errors in a list.
    const data = Array.isArray(raw) ? raw[0] : raw;
    if (!res.ok)
      throw new AiError(
        (typeof data?.error === 'string' ? data.error : data?.error?.message) ??
          (typeof data?.message === 'string' ? data.message : undefined) ??
          `The AI provider returned an error (${res.status}).`,
      );
    const text =
      provider === 'anthropic'
        ? (data?.content ?? []).map((c) => c.text ?? '').join('')
        : textOf(data?.choices?.[0]?.message?.content);
    if (!thinks) return { text, via };
    const think = thinkFilter();
    return { text: (think.push(text) + think.end()).trimStart(), via };
  }
  if (aiSource() !== 'default-key') {
    throw new AiError(
      aiSource() === 'sign-in'
        ? 'Sign in with Google to use the free allowance, or add your own API key in Settings.'
        : 'Add your own API key in Settings to use AI.',
    );
  }
  if (req.messages.some((m) => m.images?.length))
    throw new AiError('Pictures need your own API key. Add one in Settings.');
  try {
    const r = await api<{ text: string }>('/api/ai', {
      body: { ...req, maxTokens },
      signal: opts.signal,
    });
    opts.onText?.(r.text);
    return { text: r.text, via: 'default-key' };
  } finally {
    void refreshAccount();
  }
}
