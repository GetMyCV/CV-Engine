'use client';
import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Shows a fixed-width page scaled down to fit whatever space it is given.
 *
 * The report is laid out once, at the width of a printed page, and shrunk to
 * fit the screen rather than reflowed to it. That is the whole point: a
 * preview that rearranges itself on a phone is not a preview of the PDF, and
 * the first thing it does at a narrow width is run two columns into each
 * other. Scaled, what is on the screen is the page that comes out.
 */
export default function FitWidth({ width, children }: { width: number; children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [height, setHeight] = useState<number | null>(null);
  const [inset, setInset] = useState(0);

  useLayoutEffect(() => {
    const box = outer.current;
    const page = inner.current;
    if (!box || !page) return;
    const measure = () => {
      const next = Math.min(1, box.clientWidth / width);
      setScale(next);
      // A page narrower than the space it is given — A5 in a wide dialog —
      // would otherwise sit against the left edge with the rest blank.
      setInset(Math.max(0, (box.clientWidth - width * next) / 2));
      // The scaled page no longer takes its own height in the layout, so the
      // wrapper has to claim it back or everything below sits underneath.
      setHeight(page.scrollHeight * next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(page);
    return () => ro.disconnect();
  }, [width, children]);

  return (
    <div ref={outer} className="w-full overflow-hidden" style={height !== null ? { height } : undefined}>
      <div style={{ marginLeft: inset }}>
        <div ref={inner} style={{ width, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
          {children}
        </div>
      </div>
    </div>
  );
}
