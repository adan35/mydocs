import { useState } from 'react';
import { useAonEnabled } from '@/app/aon/enabled';
import { meetingsAvailable, myName, speechKey, useMeetingSettings } from '@/app/meeting/settings';
import { checkKey } from '@/app/meeting/vexa';
import { Row, Section } from '../components/Section';

export function MeetingSection() {
  const s = useMeetingSettings();
  const aon = useAonEnabled();
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  if (!meetingsAvailable || !aon) return null;
  const speech = speechKey();
  const runTest = async () => {
    setTesting(true);
    try {
      await checkKey(s.vexaKey);
      setTest({ ok: true, text: 'The key works.' });
    } catch (e) {
      setTest({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };
  return (
    <Section
      title="Calls"
      description="AON can join a Teams, Google Meet or Zoom call, or listen on this device, and write the notes. The notes use your AI key above."
    >
      <Row
        label="Your name"
        keywords="meeting"
        htmlFor="meeting-name"
        hint="As people say it in calls. The notes get a section with what concerns you."
      >
        <input
          id="meeting-name"
          className="input"
          autoComplete="name"
          placeholder={myName()}
          value={s.name}
          onChange={(e) => s.update({ name: e.target.value })}
        />
      </Row>
      <Row
        label="Vexa key, to join by link"
        keywords="meeting Teams Google Meet Zoom API key"
        htmlFor="meeting-vexa"
        hint={
          <>
            Vexa sends the agent into the call. About $0.50 an hour, with $2 free to start.{' '}
            <a
              className="font-medium text-primary underline-offset-2 hover:underline"
              href="https://vexa.ai/account"
              target="_blank"
              rel="noopener noreferrer"
            >
              Get a key
            </a>
            . Kept unencrypted in this browser. It passes through this site on its way to Vexa and
            is not stored there.
            {test && (
              <span role="status" className={`block ${test.ok ? '' : 'text-danger'}`}>
                {test.text}
              </span>
            )}
          </>
        }
      >
        <div className="flex w-full gap-2">
          <input
            id="meeting-vexa"
            className="input min-w-0 flex-1"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your Vexa key"
            value={s.vexaKey}
            onChange={(e) => {
              setTest(null);
              s.update({ vexaKey: e.target.value });
            }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            aria-label="Test the Vexa key"
            disabled={testing || !s.vexaKey.trim()}
            onClick={() => void runTest()}
          >
            {testing ? 'Testing…' : 'Test'}
          </button>
        </div>
      </Row>
      <Row
        label="Speech key, to listen on this device"
        keywords="meeting API key OpenAI Groq microphone transcribe"
        htmlFor="meeting-speech"
        hint={
          speech && !s.speechKey.trim()
            ? `Using your ${speech.provider === 'groq' ? 'Groq' : 'OpenAI'} key from above. Paste another to change it.`
            : 'An OpenAI or Groq key turns sound into text: about $0.27 an hour with OpenAI, $0.04 with Groq. Counted twice when the call and your microphone are both heard.'
        }
      >
        <input
          id="meeting-speech"
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={speech ? 'Using the key above' : 'Paste an OpenAI or Groq key'}
          value={s.speechKey}
          onChange={(e) => s.update({ speechKey: e.target.value })}
        />
      </Row>
    </Section>
  );
}
