import type { ReactNode } from 'react';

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
    <section className="mb-10">
      <h2 className="section-label">{title}</h2>
      {description && <p className="mt-1 text-caption text-steel">{description}</p>}
      <div className="mt-3 divide-y divide-hairline-soft rounded-lg border border-hairline">
        {children}
      </div>
    </section>
  );
}

export function Row({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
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
