import { create } from 'zustand';
import { isNativeApp } from '@/platform';
import { useAiSettings } from '../ai';
import { useAccount } from '../cloud';
import { prefs } from '../prefs';

/** The desktop and phone apps have no address of their own to relay calls or ask for the microphone. */
export const meetingsAvailable = !isNativeApp;

interface MeetingSettings {
  /** Key for Vexa, the service whose bot joins the call. */
  vexaKey: string;
  /** OpenAI or Groq key for turning sound into text. Empty uses the one saved under AI. */
  speechKey: string;
  /** The user's name, so notes can say what concerns them. */
  name: string;
}

const KEY = 'mydoc:meeting-settings';

export const useMeetingSettings = create<
  MeetingSettings & { update(p: Partial<MeetingSettings>): void }
>((set, get) => ({
  vexaKey: '',
  speechKey: '',
  name: '',
  ...prefs.get<Partial<MeetingSettings>>(KEY, {}),
  update(p) {
    set(p);
    const { vexaKey, speechKey, name } = get();
    prefs.set(KEY, { vexaKey, speechKey, name });
  },
}));

export const myName = () =>
  useMeetingSettings.getState().name.trim() || useAccount.getState().user?.name || '';

/** Private mode promises that nothing leaves the computer, and both ways into a call do. */
export const privateMode = () => useAiSettings.getState().provider === 'local';

export interface SpeechKey {
  provider: 'openai' | 'groq';
  key: string;
}

/** The key that turns sound into text: the one typed for meetings, else one saved under AI. */
export function speechKey(): SpeechKey | null {
  const typed = useMeetingSettings.getState().speechKey.trim();
  if (typed) return { provider: typed.startsWith('gsk_') ? 'groq' : 'openai', key: typed };
  const ai = useAiSettings.getState();
  for (const provider of ['openai', 'groq'] as const) {
    const key = (ai.provider === provider ? ai.key : ai.saved[provider]?.key)?.trim();
    if (key) return { provider, key };
  }
  return null;
}
