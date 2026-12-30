import { aiSource, useAiSettings } from '../ai';
import { useAccount } from '../cloud';
import { useSettings } from '../settings-store';

/** Whether AON is switched on in Settings. Off hides every entry point. */
export const aonEnabled = () => useSettings.getState().showAon;
export const useAonEnabled = () => useSettings((s) => s.showAon);

/** Whether AON can answer: there is a key, a local model or a shared allowance. */
export function useAonReady(): boolean {
  useAiSettings();
  useAccount();
  return !['none', 'sign-in'].includes(aiSource());
}
