import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { aiSource } from '@/app/ai';
import { closeAonDialog } from '@/app/aon/dialog';
import { dialogs } from '@/app/dialog-store';
import {
  clock,
  discardMeeting,
  finishMeeting,
  followAgain,
  joinCall,
  listenHere,
  setMic,
  useMeeting,
  write,
} from '@/app/meeting/meeting';
import { canShareSound } from '@/app/meeting/listen';
import { myName, privateMode, speechKey, useMeetingSettings } from '@/app/meeting/settings';
import { findCallLink } from '@/app/meeting/vexa';
import { navigate } from '@/app/router';
import { Dialog } from '../components/Dialog';
import { Hudhud } from './Hudhud';

export function MeetingDialog() {
  const active = useMeeting((s) => s.record !== null);
  return active ? <LiveCall /> : <StartCall />;
}

type Way = 'link' | 'call' | 'mic';

const WAYS: { id: Way; label: string; about: string }[] = [
  {
    id: 'link',
    label: 'Join with a link',
    about: 'Teams, Google Meet or Zoom. The agent joins as a guest and knows who said what.',
  },
  {
    id: 'call',
    label: 'Listen on this computer',
    about:
      'Any call app: Slack, WhatsApp, Webex. You share the call’s tab or screen with its sound.',
  },
  {
    id: 'mic',
    label: 'Microphone only',
    about: 'For a meeting in the room, or a phone on speaker.',
  },
];

function StartCall() {
  const [way, setWay] = useState<Way>('link');
  const [linkText, setLinkText] = useState('');
  const [title, setTitle] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const busy = useMeeting((s) => s.phase === 'starting');
  const vexaKey = useMeetingSettings((s) => s.vexaKey.trim());
  const input = useRef<HTMLInputElement>(null);
  const link = findCallLink(linkText);
  const missing = privateMode()
    ? 'Private mode is on, so nothing may leave this computer. Pick another AI provider to take notes on calls.'
    : ['none', 'sign-in'].includes(aiSource())
      ? 'AON needs an AI key to write the notes.'
      : way === 'link' && !vexaKey
        ? 'Joining with a link needs a Vexa key.'
        : way !== 'link' && !speechKey()
          ? 'Listening needs an OpenAI or Groq key, to turn sound into text.'
          : '';

  const start = async () => {
    setError('');
    const o = { title: title.trim() || 'Meeting', me: myName() };
    try {
      if (way === 'link') await joinCall({ ...o, link: link! });
      else await listenHere({ ...o, withCall: way === 'call' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  };

  return (
    <Dialog
      title="Take notes on a call"
      size="md"
      onClose={closeAonDialog}
      initialFocus={input}
      description="AON follows the call and saves a summary, key moments, decisions, tasks and the full transcript in your Meetings folder."
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={closeAonDialog}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !!missing || !agreed || (way === 'link' && !link)}
            onClick={() => void start()}
          >
            {busy ? 'Starting…' : way === 'link' ? 'Send the agent' : 'Start listening'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">How AON hears the call</legend>
          {WAYS.filter((w) => w.id !== 'call' || canShareSound()).map((w) => (
            <label
              key={w.id}
              className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-hover"
            >
              <input
                type="radio"
                name="meeting-way"
                className="mt-1 shrink-0"
                checked={way === w.id}
                onChange={() => setWay(w.id)}
              />
              <span className="min-w-0">
                <span className="block text-[14px] text-ink">{w.label}</span>
                <span className="block text-caption text-steel">{w.about}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {missing && (
          <p className="rounded-lg border border-hairline bg-surface p-3 text-caption text-steel">
            {missing}{' '}
            <button
              type="button"
              className="font-medium text-primary underline"
              onClick={() => {
                closeAonDialog();
                navigate({ name: 'settings' });
              }}
            >
              Open settings
            </button>
          </p>
        )}
        {way === 'link' && (
          <label className="flex flex-col gap-1 text-caption text-steel">
            Call link, or the whole invitation
            <input
              ref={input}
              className="input"
              value={linkText}
              placeholder="https://meet.google.com/abc-defg-hij"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setLinkText(e.target.value)}
            />
            {linkText.trim() && !link && (
              <span role="alert" className="text-danger">
                That is not a Teams, Google Meet or Zoom link. For other apps, listen on this
                computer.
              </span>
            )}
          </label>
        )}
        <label className="flex flex-col gap-1 text-caption text-steel">
          Name of the call
          <input
            className="input"
            value={title}
            maxLength={100}
            placeholder="Meeting"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {way !== 'link' && (
          <p className="text-caption text-steel">
            {way === 'call' &&
              'Pick the call’s tab and turn on “Also share tab audio”, or share the whole screen with its sound for a desktop app. Wear headphones, or your microphone hears the others too. '}
            Muting yourself in the call does not mute AON: use its own microphone button. Keep My
            Doc open.
          </p>
        )}
        <label className="flex cursor-pointer items-start gap-2 text-[14px] text-ink">
          <input
            type="checkbox"
            className="mt-1 shrink-0"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
          />
          <span>
            Everyone on the call knows it is being written down and agrees
            <span className="block text-caption text-steel">
              Many places require this by law.{' '}
              {way === 'link'
                ? 'What is said goes to Vexa and your AI provider. Vexa keeps a transcript until you delete it there.'
                : 'The sound goes to your speech provider, and the text to your AI provider.'}
            </span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function LiveCall() {
  const { record, phase, status, error, warning, micOn, waiting } = useMeeting();
  const end = useRef<HTMLDivElement>(null);
  const count = record?.lines.length ?? 0;
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a clean-up.
    void end.current?.scrollIntoView({ block: 'nearest' });
  }, [count]);
  if (!record) return null;
  const listens = record.kind === 'listen';
  const working = phase === 'finishing' || phase === 'starting';

  const discard = async () => {
    const sure = await dialogs.confirm({
      title: 'Throw this call away?',
      message: 'The transcript is deleted and no notes are written.',
      confirmLabel: 'Throw away',
      danger: true,
    });
    if (sure) await discardMeeting();
  };

  return (
    <Dialog
      title={record.title}
      size="lg"
      onClose={closeAonDialog}
      description="You can close this window: AON keeps going."
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={working}
            onClick={() => void discard()}
          >
            Throw away
          </button>
          {listens && phase === 'live' && (
            <button type="button" className="btn btn-secondary" onClick={() => setMic(!micOn)}>
              {micOn ? <Mic size={16} aria-hidden /> : <MicOff size={16} aria-hidden />}
              {micOn ? 'Mute my microphone' : 'Unmute my microphone'}
            </button>
          )}
          {phase === 'stuck' && !listens && !record.ended && (
            <button type="button" className="btn btn-secondary" onClick={followAgain}>
              Try again
            </button>
          )}
          {phase === 'stuck' && waiting > 0 && (
            <button type="button" className="btn btn-secondary" onClick={() => void write()}>
              Write notes without the missing sound
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={working}
            onClick={() => void finishMeeting()}
          >
            {phase === 'stuck'
              ? waiting > 0
                ? 'Try again'
                : 'Write the notes'
              : 'End and write notes'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {phase !== 'stuck' && (
          <p role="status" className="flex items-center gap-2 text-steel">
            <Hudhud state={phase === 'finishing' ? 'thinking' : 'listening'} size={36} />
            {status || 'Starting…'}
          </p>
        )}
        {[error, warning].filter(Boolean).map((text) => (
          <p key={text} role="alert" className="text-danger">
            {text}
          </p>
        ))}
        {count > 0 ? (
          <div
            className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto rounded-lg border border-hairline p-3 text-[14px]"
            tabIndex={0}
            role="region"
            aria-label="Live transcript"
          >
            {record.lines.map((l, i) => (
              <p key={i} className="break-words text-ink">
                <span className="text-caption text-steel tabular-nums">{clock(l.at)}</span>{' '}
                <span className="font-medium">{l.speaker}:</span> {l.text}
              </p>
            ))}
            <div ref={end} />
          </div>
        ) : (
          phase === 'live' && (
            <p className="text-caption text-steel">
              What is said shows up here, about {listens ? '20' : '10'} seconds later.
            </p>
          )
        )}
      </div>
    </Dialog>
  );
}
