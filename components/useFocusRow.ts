'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/**
 * Opens an inbox at one row.
 *
 * A project links to its client's request or questionnaire as
 * `/requests/?open=<id>`. Landing on the page is not enough once there are
 * more than a handful: this clears whatever filter is on, scrolls that card
 * into the middle of the screen and rings it for a few seconds, so the row
 * the project meant is the one the eye lands on.
 *
 * The query is then dropped from the URL, so a refresh or a back-and-forth
 * does not keep dragging the page back to the same card.
 */
export function useFocusRow(ready: boolean, onFocus?: () => void): string | null {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const wanted = params.get('open');
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    if (!wanted || !ready) return;
    setFocus(wanted);
    onFocus?.();
    router.replace(pathname);
    // The filter may have just changed, so let the row render before scrolling.
    const scroll = setTimeout(() => {
      document.getElementById(`row-${wanted}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    const clear = setTimeout(() => setFocus(null), 4000);
    return () => {
      clearTimeout(scroll);
      clearTimeout(clear);
    };
    // onFocus is a fresh closure on every render; the id is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, ready, router, pathname]);

  return focus;
}

/** The ring that marks the row a project sent the admin to. */
export const focusRing = (on: boolean) => (on ? 'scroll-mt-24 ring-2 ring-brand-400 ring-offset-2' : 'scroll-mt-24');
