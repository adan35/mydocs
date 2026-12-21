import { create } from 'zustand';

export interface ImageCardRequest {
  /** Document name, shown small above the quote. */
  title: string;
  /** Markdown for the card: a selection or a block. */
  markdown: string;
}

interface ImageCardState {
  request: ImageCardRequest | null;
  show(request: ImageCardRequest): void;
  close(): void;
}

export const useImageCard = create<ImageCardState>((set) => ({
  request: null,
  show: (request) => set({ request }),
  close: () => set({ request: null }),
}));
