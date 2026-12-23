import { useEffect, useRef, useState } from 'react';

/** Text a save refused or has not reached yet, so leaving the page keeps it. */
const unsaved = new Map<string, string>();

const PAUSE_MS = 800;

/**
 * T9.37. A text field that saves itself: after a short pause in the typing,
 * and at once when its page goes away. The Save buttons it replaces lost the
 * text of anyone who did not know they had to press one.
 */
export function useSavedText(key: string, stored: string, save: (text: string) => Promise<unknown>) {
  const [value, setValue] = useState(unsaved.get(key) ?? stored);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(unsaved.get(key) ?? stored);
  }, [key, stored]);

  const commit = async () => {
    const text = unsaved.get(key);
    if (text === undefined) return;
    setState('saving');
    try {
      await save(text);
      // Typed on while it was saving: the next pause saves the rest.
      if (unsaved.get(key) === text) unsaved.delete(key);
      setError(null);
      setState('saved');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('idle');
    }
  };
  const latest = useRef(commit);
  latest.current = commit;

  useEffect(() => {
    if (!unsaved.has(key)) return;
    const t = setTimeout(() => void latest.current(), PAUSE_MS);
    return () => clearTimeout(t);
  }, [key, value]);

  useEffect(() => () => void latest.current(), []);

  const change = (text: string) => {
    if (text === stored) unsaved.delete(key);
    else unsaved.set(key, text);
    setState('idle');
    setValue(text);
  };

  return { value, change, state, error };
}
