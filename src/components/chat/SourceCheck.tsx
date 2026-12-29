import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Source } from './Citations';
import { SHOWN, doubtLine, lines, silentLine, type Check } from './doubts';

/** Looks up the values and quotations of a finished text in its sources (T11.13). No model is asked. */
export function useSourceCheck(text: string, sourcesJson: string | null | undefined): Check | null {
  const [check, setCheck] = useState<Check | null>(null);
  useEffect(() => {
    setCheck(null);
    if (!text || !sourcesJson) return;
    let here = true;
    (async () => invoke<Check>('check_sources', { text, sources: JSON.parse(sourcesJson) as Source[] }))()
      .then((c) => here && setCheck(c))
      // Without a check there is no line under the answer, and so no promise.
      .catch((e) => console.error('The sources could not be checked', e));
    return () => {
      here = false;
    };
  }, [text, sourcesJson]);
  return check;
}

/**
 * What the check found, under an answer or a draft. It also says what names no
 * source: a line that is missing would read as "all is well".
 */
export function SourceCheck({ check, whole = false }: { check: Check | null; /** Also name the sentences without a page. */ whole?: boolean }) {
  if (!check || !(whole || check.found || check.doubts.length || check.unnamed)) return null;
  const { doubts } = check;
  return (
    <div className="mt-2 text-xs text-muted-foreground" role="note" title="Anukri compares numbers and quotations. It cannot tell if a sentence in other words means the same.">
      {doubts.length > 0 && (
        // Darker than the warning colour alone, which is too pale for small words on white.
        <div className="mb-1 text-[color-mix(in_oklch,var(--warning)_65%,var(--foreground))]">
          <p className="font-medium">Check this yourself:</p>
          <ul className="mt-0.5 flex flex-col gap-0.5">
            {doubts.slice(0, SHOWN).map((d) => (
              <li key={`${d.kind} ${d.what} ${d.sources}`} className="break-words">
                {doubtLine(d)}
              </li>
            ))}
            {doubts.length > SHOWN && <li>And {doubts.length - SHOWN} more.</li>}
          </ul>
        </div>
      )}
      <p>{lines(check)}</p>
      {whole && <p>{silentLine(check)}</p>}
    </div>
  );
}
