import { createContext, useContext, type ReactNode } from 'react';
import { settingMatches } from '@/domain/setting-match';

/** What is typed in the Settings search. */
export const SettingsQuery = createContext('');
const SectionTitle = createContext('');

/**
 * Marks an element as a setting the search can find. A miss is hidden by CSS, not unmounted,
 * so a row being edited keeps its focus when its own text stops matching.
 */
export function useSettingMark(text: string) {
  const query = useContext(SettingsQuery);
  const title = useContext(SectionTitle);
  return {
    'data-setting': '',
    'data-miss': settingMatches(query, `${title} ${text}`) ? undefined : '',
  };
}

export function Section({
  title,
  children,
  description,
}: {
  title: string;
  children: ReactNode;
  description?: string;
}) {
  return (
    <section className="settings-section mb-10">
      <h2 className="section-label">{title}</h2>
      {description && <p className="mt-1 text-caption text-steel">{description}</p>}
      <div className="mt-3 rounded-lg border border-hairline">
        <SectionTitle value={title}>{children}</SectionTitle>
      </div>
    </section>
  );
}

export function Row({
  label,
  hint,
  keywords = '',
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  /** Other words people search for: option names, synonyms, text of a hint that isn't a string. */
  keywords?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  const mark = useSettingMark(`${label} ${typeof hint === 'string' ? hint : ''} ${keywords}`);
  return (
    <div
      {...mark}
      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="text-[14px] text-ink">
          {label}
        </label>
        {hint && <p className="text-caption text-steel">{hint}</p>}
      </div>
      {/* One fixed control column, so inputs, selects and buttons line up row to row. */}
      <div className="max-w-full min-w-0 sm:flex sm:w-72 sm:shrink-0 sm:justify-end">
        {children}
      </div>
    </div>
  );
}
