import { Search } from 'lucide-react';

/** The search field above a list. */
export function Filter({
  value,
  onChange,
  label,
  placeholder = 'Filter',
}: {
  value: string;
  onChange(v: string): void;
  label: string;
  placeholder?: string;
}) {
  return (
    <label className="relative block min-w-[150px] flex-[0_1_240px] max-sm:flex-1">
      <Search
        size={16}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-steel"
        aria-hidden
      />
      <input
        type="search"
        className="input !pl-9"
        placeholder={placeholder}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
