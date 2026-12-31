import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { signOut, useAccount, cloudAvailable } from '@/app/cloud';
import { isNativeApp } from '@/platform';
import { AiError, complete, listModels, useAiSettings, type AiSettings } from '@/app/ai';
import { AI_PROVIDERS, providerInfo } from '@/app/ai-providers';
import { dialogs } from '@/app/dialog-store';
import { useUi } from '@/app/ui-store';
import { navigate } from '@/app/router';
import { Row, Section } from '../components/Section';
import { SignIn } from './SignIn';

export function AccountSection() {
  const user = useAccount((s) => s.user);
  if (!cloudAvailable) {
    return (
      <Section title="Account & sharing">
        <Row
          label="Google sign-in"
          hint={
            isNativeApp
              ? 'Open My Doc in your browser to sign in and share. Your documents here stay on this device.'
              : 'Sharing is not set up on this site. Your documents stay on this device.'
          }
        >
          <span className="text-[14px] text-steel">Unavailable</span>
        </Row>
      </Section>
    );
  }
  return (
    <Section
      title="Account & sharing"
      description="Signing in lets you share documents and edit them together. Documents you don't share never leave this device."
    >
      {user ? (
        <>
          <Row label={user.name} hint={user.email} keywords="sign out log out Google">
            <button type="button" className="btn btn-secondary" onClick={signOut}>
              Sign out
            </button>
          </Row>
          <Row
            label="Teams"
            keywords="manage people groups"
            hint="Groups of people you share with, so you add them only once."
          >
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void dialogs.teams()}
            >
              Manage
            </button>
          </Row>
          <Row label="Shared" hint="Documents other people shared with you.">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate({ name: 'shared' })}
            >
              Open
            </button>
          </Row>
        </>
      ) : (
        <Row label="Sign in" keywords="log in login" hint="Use your Google account.">
          <SignIn />
        </Row>
      )}
    </Section>
  );
}

/** False once the user has moved on to another provider, key or server. */
const sameSource = (asked: AiSettings) => {
  const now = useAiSettings.getState();
  return now.provider === asked.provider && now.key === asked.key && now.baseUrl === asked.baseUrl;
};

export function AiSection() {
  const ai = useAiSettings();
  const user = useAccount((s) => s.user);
  const usage = useAccount((s) => s.ai);
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const local = ai.provider === 'local';
  const hasOwn = !local && !!ai.key.trim();
  const info = providerInfo(ai.provider);
  const [models, setModels] = useState<string[]>([]);
  // A result or a model list belongs to the provider and key it came from.
  useEffect(() => {
    setTest(null);
    setModels([]);
  }, [ai.provider, ai.key, ai.baseUrl]);
  const suggestModels = async () => {
    if (models.length) return;
    const asked = useAiSettings.getState();
    const found = await listModels();
    if (sameSource(asked)) setModels(found);
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    const asked = useAiSettings.getState();
    try {
      await complete({
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        maxTokens: 8,
      });
      if (sameSource(asked))
        setTest({ ok: true, text: local ? 'The model answered.' : 'The key works.' });
    } catch (e) {
      if (sameSource(asked))
        setTest({
          ok: false,
          text: e instanceof AiError || e instanceof Error ? e.message : 'The test failed.',
        });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      title="AI"
      description={
        local
          ? 'Private mode: AON talks only to a model running on your own computer. Nothing is sent to the internet.'
          : 'Bring your own API key. It stays on this device and is sent only to the provider you pick.'
      }
    >
      <Row
        label="Provider"
        keywords={`Ollama local ${Object.values(AI_PROVIDERS)
          .map((p) => p.label)
          .join()}`}
        htmlFor="ai-provider"
      >
        <button
          id="ai-provider"
          type="button"
          className="input flex items-center justify-between gap-2 text-left"
          aria-haspopup="dialog"
          aria-label={`Provider: ${info.label}`}
          onClick={() => useUi.getState().setOverlay('ai-provider')}
        >
          <span className="truncate">{info.label}</span>
          <ChevronDown size={16} className="shrink-0 text-steel" aria-hidden />
        </button>
      </Row>
      {!local && (
        <Row
          label="API key"
          keywords="password token stored unencrypted"
          htmlFor="ai-key"
          hint={
            <>
              Stored unencrypted in this browser&apos;s local storage.{' '}
              <a
                className="font-medium text-primary underline-offset-2 hover:underline"
                href={info.keyUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Get a key from {info.label}
              </a>
            </>
          }
        >
          <div className="flex w-full gap-2">
            <input
              id="ai-key"
              className="input min-w-0 flex-1"
              type={show ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder={`Paste your ${info.label} key`}
              value={ai.key}
              onChange={(e) => ai.update({ key: e.target.value })}
            />
            <button type="button" className="btn btn-secondary" onClick={() => setShow((v) => !v)}>
              {show ? 'Hide' : 'Show'}
            </button>
          </div>
        </Row>
      )}
      {local && (
        <Row
          label="Server address"
          keywords="URL Ollama local"
          htmlFor="ai-url"
          hint="Ollama, LM Studio or llama.cpp on this computer. Start Ollama with OLLAMA_ORIGINS set to this site."
        >
          <input
            id="ai-url"
            className="input"
            value={ai.baseUrl}
            spellCheck={false}
            onChange={(e) => ai.update({ baseUrl: e.target.value })}
          />
        </Row>
      )}
      <Row
        label="Model"
        keywords="GPT Claude Gemini"
        htmlFor="ai-model"
        hint={
          local
            ? 'The model your server has, for example llama3.2 (see ollama list).'
            : !hasOwn && user && usage?.defaultKey
              ? `The free allowance uses this site's model. With your own key: ${ai.model.trim() || info.model}.`
              : ai.model.trim()
                ? `Your choice. Clear it to go back to ${info.model}.`
                : `Picked for ${info.label}. Type another to change it.`
        }
      >
        <input
          id="ai-model"
          className="input placeholder:text-ink placeholder:opacity-100"
          value={ai.model}
          spellCheck={false}
          autoComplete="off"
          // The provider's own model, shown as chosen until the user types another.
          placeholder={info.model}
          list="ai-models"
          onFocus={() => void suggestModels()}
          onChange={(e) => ai.update({ model: e.target.value })}
        />
        <datalist id="ai-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Row>
      <Row
        keywords="test API key free allowance"
        label={local ? 'Private mode' : hasOwn ? 'Using your own key' : 'No key added'}
        hint={
          local
            ? 'AI requests go only to the address above, never to a provider or this site. Voice typing is off.'
            : hasOwn
              ? 'AI requests go straight to your provider and use your own account.'
              : !cloudAvailable
                ? 'Add a key to use AI features.'
                : user
                  ? usage?.defaultKey
                    ? `Free allowance: ${Math.max(0, usage.limit - usage.used).toLocaleString()} of ${usage.limit.toLocaleString()} tokens left this month.`
                    : 'There is no free allowance on this site. Add your own key to use AI.'
                  : 'Sign in with Google to use a limited free allowance, or add your own key.'
        }
      >
        <div className="flex items-center gap-2">
          {test && (
            <span
              role="status"
              className={`text-caption ${test.ok ? 'text-steel' : 'text-danger'}`}
            >
              {test.text}
            </span>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={testing}
            onClick={() => void runTest()}
          >
            {testing ? 'Testing…' : 'Test'}
          </button>
        </div>
      </Row>
    </Section>
  );
}
