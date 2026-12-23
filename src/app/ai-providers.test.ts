import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { complete, listModels, loadAiSettings, useAiSettings } from './ai';
import { AI_PROVIDER_IDS, providerInfo, searchProviders, type AiProvider } from './ai-providers';

const ids = (q: string) => searchProviders(q).map((r) => r.id);
const ask = [{ role: 'user' as const, content: 'hi' }];
const reply = (body: unknown, status = 200) =>
  vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
const ok = () => reply({ choices: [{ message: { content: 'Hello' } }] });
const use = (provider: AiProvider, key = 'k') =>
  useAiSettings.setState({ provider, key, model: '', saved: {} });

beforeEach(() => use('anthropic', ''));
afterEach(() => vi.unstubAllGlobals());

describe('provider search', () => {
  it('lists everything when empty and forgives spacing and case', () => {
    expect(ids('')).toEqual(AI_PROVIDER_IDS);
    expect(ids('open ai')[0]).toBe('openai');
    expect(ids('GROK')[0]).toBe('xai');
    expect(ids('ollama')).toEqual(['local']);
    expect(ids('zzz')).toEqual([]);
  });
  it('puts name matches before matches on what a provider offers', () => {
    expect(ids('deepseek')[0]).toBe('deepseek');
    expect(ids('open')[0]).toBe('openai');
  });
  it('says which provider reaches a model maker that refuses browsers', () => {
    expect(searchProviders('kimi')).toEqual([{ id: 'openrouter', via: 'Kimi (Moonshot)' }]);
    expect(ids('perplexity')).toEqual(['openrouter']);
  });
});

describe('a key per provider', () => {
  it('never carries a key over to another provider, and brings it back', () => {
    const { update } = useAiSettings.getState();
    update({ key: 'sk-ant-1', model: 'claude-opus' });
    update({ provider: 'groq' });
    expect(useAiSettings.getState()).toMatchObject({ provider: 'groq', key: '', model: '' });
    update({ key: 'gsk_1' });
    update({ provider: 'anthropic' });
    expect(useAiSettings.getState()).toMatchObject({ key: 'sk-ant-1', model: 'claude-opus' });
    expect(useAiSettings.getState().saved.groq?.key).toBe('gsk_1');
    update({ key: '' });
    expect(JSON.stringify(localStorage.getItem('mydoc:ai'))).not.toContain('sk-ant-1');
  });
  it('reads settings saved before this', () => {
    expect(loadAiSettings({ provider: 'openai', key: 'sk-1', model: 'gpt-4o' })).toMatchObject({
      provider: 'openai',
      key: 'sk-1',
      model: 'gpt-4o',
      saved: {},
    });
    expect(loadAiSettings({ provider: 'local', key: 'sk-ant-1', model: 'llama3.2' })).toMatchObject(
      { key: '', model: 'llama3.2', saved: { anthropic: { key: 'sk-ant-1' } } },
    );
  });
});

describe('calls', () => {
  it.each(AI_PROVIDER_IDS.filter((id) => id !== 'anthropic' && id !== 'local'))(
    '%s: right address, key and default model',
    async (id) => {
      use(id, ' key-1 ');
      const f = ok();
      vi.stubGlobal('fetch', f);
      expect((await complete({ messages: ask, maxTokens: 100 })).text).toBe('Hello');
      const [url, init] = f.mock.calls[0]!;
      expect(url).toBe(`${providerInfo(id).url}/chat/completions`);
      expect(init.headers).toMatchObject({ authorization: 'Bearer key-1' });
      const body = JSON.parse(init.body as string);
      expect(body.model).toBe(providerInfo(id).model);
      expect(id === 'openai' ? body.max_completion_tokens : body.max_tokens).toBeGreaterThan(99);
    },
  );
  it('uses the typed model instead of the default, with room to think', async () => {
    use('anthropic');
    const f = reply({
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'A' },
      ],
    });
    vi.stubGlobal('fetch', f);
    const sent = (n: number) => JSON.parse(f.mock.calls[n]![1].body as string);
    expect((await complete({ messages: ask, maxTokens: 100 })).text).toBe('A');
    expect(sent(0).model).toBe('claude-opus-5-6');
    expect(sent(0).max_tokens).toBeGreaterThan(4096);
    useAiSettings.getState().update({ model: 'claude-haiku-5-5' });
    await complete({ messages: ask });
    expect(sent(1).model).toBe('claude-haiku-5-5');
  });
  it('hides thinking, whether tagged or sent as parts', async () => {
    use('groq');
    vi.stubGlobal('fetch', reply({ choices: [{ message: { content: '<think>x</think>\nA' } }] }));
    expect((await complete({ messages: ask })).text).toBe('A');
    use('mistral');
    const parts = [
      { type: 'thinking', thinking: [] },
      { type: 'text', text: 'B' },
    ];
    vi.stubGlobal('fetch', reply({ choices: [{ message: { content: parts } }] }));
    expect((await complete({ messages: ask })).text).toBe('B');
  });
  it("shows the provider's own error, whatever its shape", async () => {
    use('gemini');
    vi.stubGlobal('fetch', reply([{ error: { message: 'API key not valid' } }], 400));
    await expect(complete({ messages: ask })).rejects.toThrow('API key not valid');
    use('mistral');
    vi.stubGlobal('fetch', reply({ message: 'Unauthorized' }, 401));
    await expect(complete({ messages: ask })).rejects.toThrow('Unauthorized');
  });
  it('names the provider when the browser could not reach it', async () => {
    use('together');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(complete({ messages: ask })).rejects.toThrow(/Together AI.*browser/);
  });
  it('suggests models, and stays quiet without a key or on failure', async () => {
    use('gemini');
    vi.stubGlobal('fetch', reply({ data: [{ id: 'models/b' }, { id: 'a' }] }));
    expect(await listModels()).toEqual(['a', 'b']);
    vi.stubGlobal('fetch', reply({ error: {} }, 401));
    expect(await listModels()).toEqual([]);
    use('gemini', '');
    const f = ok();
    vi.stubGlobal('fetch', f);
    expect(await listModels()).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});
