import { TextQuote, X } from 'lucide-react';
import { useAon, type Quote } from '@/app/aon/chat';

/** The selected text a question is about, with a way to leave it out. */
export function QuoteChip({ quote }: { quote: Quote }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-md bg-surface-soft py-1 pr-1 pl-2.5 text-caption text-steel">
      <TextQuote size={14} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={quote.text}>
        {quote.text}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label="Leave out the selected text"
        onClick={() => useAon.setState({ quote: null })}
      >
        <X size={14} />
      </button>
    </div>
  );
}
