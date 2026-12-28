import { useState } from 'react';
import { asEmoji } from '@/domain/properties';
import { Dialog } from '../components/Dialog';

const ICONS =
  '📄 📝 📌 📚 📖 🗂️ 🗓️ ✅ 💡 🎯 🚀 ⭐ 🔥 ❤️ 🏠 💼 💰 📈 🧾 🛒 🎓 🔬 🧠 💻 ⚙️ 🔒 🌍 ✈️ 🚗 🍽️ 🏋️ 🩺 🎨 🎵 🎬 📷 🎁 🎉 👥 📞 ✉️ 🌱 ☀️ 🌙 🐶 🐱 ⚠️ ❓'.split(
    ' ',
  );

/** Chooses the emoji shown for a document. */
export function IconDialog({
  current,
  onPick,
}: {
  current: string;
  onPick(icon: string | null): void;
}) {
  const [typed, setTyped] = useState('');
  const own = asEmoji(typed);
  return (
    <Dialog
      title="Document icon"
      onClose={() => onPick(null)}
      footer={
        <>
          {current && (
            <button type="button" className="btn btn-ghost mr-auto" onClick={() => onPick('')}>
              No icon
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => onPick(null)}>
            Cancel
          </button>
        </>
      }
    >
      <div className="grid grid-cols-6 sm:grid-cols-8 gap-1">
        {ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            className="flex aspect-square items-center justify-center rounded-md text-[22px] hover:bg-hover aria-pressed:bg-active"
            aria-pressed={icon === current}
            aria-label={`Icon ${icon}`}
            onClick={() => onPick(icon)}
          >
            {icon}
          </button>
        ))}
      </div>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (own) onPick(own);
        }}
      >
        <input
          className="input"
          aria-label="Any other emoji"
          placeholder="Or type any other emoji"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={!own}>
          Use
        </button>
      </form>
    </Dialog>
  );
}
