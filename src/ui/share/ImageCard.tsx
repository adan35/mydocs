import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, Download, Image as ImageIcon } from 'lucide-react';
import { Dialog } from '../components/Dialog';
import { useImageCard } from '@/app/image-card-store';
import { renderMarkdown } from '@/lib/markdown/render';
import { saveFile } from '@/platform';
import { toast } from '@/app/toast-store';
import { useResolvedTheme } from '../hooks';

type Look = 'light' | 'dark' | 'accent';

const WIDTH = 1080;
const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
const FONT = 'Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
const LOOKS: Record<Look, { bg: string; ink: string; soft: string; mark: string; rule: string }> = {
  light: { bg: '#ffffff', ink: '#1a1a1a', soft: '#6f6c64', mark: '#fef7d6', rule: '#e5e3df' },
  dark: { bg: '#1c1d21', ink: '#f2f1ec', soft: '#a3a19a', mark: '#4a3f14', rule: '#34363c' },
  accent: { bg: '#5645d4', ink: '#ffffff', soft: '#d9d3fb', mark: '#f9e79f', rule: '#7a6ce0' },
};

/**
 * The card is drawn with inline styles only: it's exported through an SVG image,
 * where the app's stylesheets don't apply.
 */
function styledHtml(html: string, look: Look): string {
  const c = LOOKS[look];
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const paint = (selector: string, style: string) => {
    for (const el of doc.querySelectorAll<HTMLElement>(selector)) el.setAttribute('style', style);
  };
  const base = `margin:0 0 22px;font:inherit;color:${c.ink};`;
  paint('p', `${base}font-size:40px;line-height:1.45;`);
  paint('h1', `${base}font-size:56px;line-height:1.2;font-weight:650;`);
  paint('h2, h3', `${base}font-size:46px;line-height:1.25;font-weight:650;`);
  paint('ul, ol', `${base}padding-left:52px;font-size:38px;line-height:1.5;`);
  paint('li', `margin:0 0 12px;`);
  paint('strong', 'font-weight:650;');
  paint('em', 'font-style:italic;');
  paint('del', 'text-decoration:line-through;');
  paint(
    'code',
    `font:.88em "JetBrains Mono", Consolas, ui-monospace, monospace;background:${look === 'light' ? '#f6f5f4' : 'rgba(255,255,255,.1)'};padding:2px 8px;border-radius:6px;`,
  );
  paint(
    'mark',
    `background:${c.mark};color:${look === 'accent' ? '#1a1a1a' : 'inherit'};border-radius:4px;padding:0 2px;`,
  );
  paint('blockquote', `${base}border-left:6px solid ${c.rule};padding:0 0 0 30px;color:${c.soft};`);
  paint('a', 'color:inherit;text-decoration:none;');
  paint('.heading-anchor', 'display:none;');
  // Anything with scripts or media can't be drawn; it's dropped rather than rendered broken.
  for (const el of doc.querySelectorAll(
    'script, iframe, video, audio, svg, .mermaid-block, .katex',
  ))
    el.remove();
  return doc.body.innerHTML;
}

/** Draws the card into a PNG through an SVG image (2x for sharp text). */
async function cardToPng(card: HTMLElement): Promise<Blob> {
  const clone = card.cloneNode(true) as HTMLElement;
  clone.style.transform = '';
  clone.style.transformOrigin = '';
  const xml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${card.offsetWidth}" height="${card.offsetHeight}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
  // A data address, not a blob: Chromium treats blob images as foreign and refuses to
  // read the canvas back, which would leave nothing to copy or save.
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = card.offsetWidth * 2;
  canvas.height = card.offsetHeight * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.drawImage(img, 0, 0);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('The image could not be made.'))),
      'image/png',
    ),
  );
}

const fileSafe = (s: string) =>
  s
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .slice(0, 80);

export function ImageCardHost() {
  const request = useImageCard((s) => s.request);
  if (!request) return null;
  return <ImageCardDialog key={request.title + request.markdown} request={request} />;
}

function ImageCardDialog({ request }: { request: { title: string; markdown: string } }) {
  const dark = useResolvedTheme() === 'dark';
  const [look, setLook] = useState<Look>(() => (dark ? 'dark' : 'light'));
  const [credit, setCredit] = useState(true);
  const [scale, setScale] = useState(0.4);
  const card = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const html = styledHtml(renderMarkdown(request.markdown).html, look);

  // Fit the 1080px card into the dialog by scaling it; the export uses the unscaled size.
  useLayoutEffect(() => {
    const fit = () => {
      const w = frame.current?.clientWidth ?? WIDTH;
      setScale(Math.min(1, w / WIDTH));
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (frame.current) ro.observe(frame.current);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void copy();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, credit]);

  const c = LOOKS[look];
  const height = card.current?.offsetHeight ?? 400;
  const name = fileSafe(request.title);

  const png = () => cardToPng(card.current!);
  const copy = async () => {
    try {
      const blob = await png();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast({ message: 'Card copied. Paste it into any chat or document.', tone: 'success' });
    } catch {
      toast({
        message: "Copying images isn't allowed here. Use Save .png instead.",
        tone: 'error',
      });
    }
  };
  const save = async () => {
    try {
      if (await saveFile(await png(), `${name}-card.png`))
        toast({ message: 'Card saved.', tone: 'success' });
    } catch {
      toast({ message: 'The image could not be made. Try a shorter selection.', tone: 'error' });
    }
  };

  return (
    <Dialog
      title="Share as image"
      description="A picture of the selected text, ready for a chat, a slide or a post."
      size="lg"
      onClose={() => useImageCard.getState().close()}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => void save()}>
            <Download size={16} aria-hidden /> Save .png
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void copy()}>
            <Copy size={16} aria-hidden /> Copy image
          </button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Card look"
          className="flex gap-1 rounded-md border border-hairline p-0.5"
        >
          {(['light', 'dark', 'accent'] as Look[]).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={look === l}
              className={`tap h-7 rounded px-3 text-caption font-medium capitalize ${look === l ? 'bg-active text-ink' : 'text-steel hover:bg-hover'}`}
              onClick={() => setLook(l)}
            >
              {l}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-caption text-charcoal">
          <input
            type="checkbox"
            className="accent-(--primary)"
            checked={credit}
            onChange={(e) => setCredit(e.target.checked)}
          />
          Show “Made with My Doc”
        </label>
      </div>

      <div
        ref={frame}
        className="overflow-hidden rounded-lg border border-hairline bg-surface-soft p-4"
      >
        <div style={{ height: height * scale }}>
          <div
            ref={card}
            role="img"
            aria-label="Image card preview"
            style={{
              width: WIDTH,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              background: c.bg,
              color: c.ink,
              fontFamily: FONT,
              padding: '64px 72px 48px',
              border: look === 'light' ? `1px solid ${c.rule}` : 'none',
              borderRadius: 20,
              boxSizing: 'border-box',
            }}
          >
            <div
              style={{
                fontSize: 22,
                letterSpacing: 2,
                textTransform: 'uppercase',
                color: c.soft,
                margin: '0 0 26px',
              }}
            >
              {request.title}
            </div>
            <div dangerouslySetInnerHTML={{ __html: html }} />
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                borderTop: credit ? `1px solid ${c.rule}` : 'none',
                paddingTop: credit ? 24 : 0,
                fontSize: 22,
                color: c.soft,
              }}
            >
              {credit && (
                <>
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: look === 'accent' ? '#f9e79f' : '#5645d4',
                      display: 'inline-block',
                    }}
                  />
                  <span>Made with My Doc</span>
                  <span style={{ marginLeft: 'auto' }}>
                    {new Date().toLocaleDateString(undefined, {
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <p className="mt-3 flex items-center gap-1.5 text-caption text-steel">
        <ImageIcon size={14} aria-hidden /> 2160 pixels wide. {mod} + Enter copies. Select other
        text in the document to make another card.
      </p>
    </Dialog>
  );
}
