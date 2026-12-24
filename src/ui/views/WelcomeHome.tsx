import type { ReactNode } from 'react';
import { ArrowRight, BookOpen, Files, FolderOpen, PenLine } from 'lucide-react';
import type { Entry } from '@/domain/types';
import * as A from '@/app/actions';
import { Page } from '../components/Page';
import { pickImport } from '../import-pickers';
import { useTree } from '../hooks';

/** Home before the user has added anything: three ways in, instead of an empty dashboard. */
export function WelcomeHome() {
  const guides = useTree()!.liveFiles();
  return (
    <Page
      title={
        <span className="block max-w-[18ch] text-balance text-[32px] leading-[1.05] sm:text-[44px]">
          All your documents in one place
        </span>
      }
      subtitle={
        <p className="mt-3 max-w-[52ch] text-[16px] leading-relaxed text-slate">
          Read, edit and search Markdown, Word, Excel, PDF and more. Everything stays on this
          device. No account needed.
        </p>
      }
    >
      <section
        aria-label="Get started"
        className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-5 md:grid-cols-3"
      >
        <Start
          icon={<FolderOpen />}
          label="Open a folder"
          hint="Subfolders stay as they are"
          onClick={() => pickImport('folder', null)}
        />
        <Start
          icon={<Files />}
          label="Open files"
          hint="Pick one file or many at once"
          onClick={() => pickImport('files', null)}
        />
        <Start
          icon={<PenLine />}
          label="Start writing"
          hint="A blank page that saves itself"
          onClick={() => void A.newDocument(null)}
        />
      </section>
      <p className="mt-5 text-[14px] text-steel pointer-coarse:hidden">
        You can also drop files or folders anywhere in this window.
      </p>

      {guides.length > 0 && (
        <section className="mt-12">
          <h2 className="section-label mb-2">New here? Read a short guide</h2>
          <ul className="divide-y divide-hairline-soft rounded-lg border border-hairline">
            {guides.map((e) => (
              <GuideRow key={e.id} entry={e} />
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}

function Start({
  icon,
  label,
  hint,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      className="card start-card flex items-center gap-4 p-4 text-left md:flex-col md:items-start md:p-5"
      onClick={onClick}
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-ink [&>svg]:size-6">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[18px] font-semibold text-ink">{label}</span>
        <span className="mt-0.5 block text-[14px] text-steel">{hint}</span>
      </span>
    </button>
  );
}

function GuideRow({ entry }: { entry: Entry }) {
  return (
    <li>
      <button
        type="button"
        className="tap group flex w-full items-center gap-3 px-4 py-2.5 text-left text-[14px] text-ink hover:bg-hover"
        onClick={() => void A.openEntry(entry.id)}
      >
        <BookOpen size={16} className="shrink-0 text-steel" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{entry.name.replace(/\.md$/, '')}</span>
        <ArrowRight size={16} className="shrink-0 text-stone" aria-hidden />
      </button>
    </li>
  );
}
