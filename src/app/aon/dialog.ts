import { create } from 'zustand';

/** The AON dialogs (tidy-up, capture and calls) share one slot. */
export const useAonDialog = create<{ kind: 'tidy' | 'capture' | 'meeting' | null; seed: string }>(
  () => ({
    kind: null,
    seed: '',
  }),
);

export const openTidy = () => useAonDialog.setState({ kind: 'tidy', seed: '' });
export const openCapture = (seed = '') => useAonDialog.setState({ kind: 'capture', seed });
export const openMeeting = () => useAonDialog.setState({ kind: 'meeting', seed: '' });
export const closeAonDialog = () => useAonDialog.setState({ kind: null, seed: '' });
