import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Setting } from './Setting';

/** Someone on the same network can read what goes to this address. */
const open = (host: string) => /^http:/i.test(host) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(host);

/** The key of the model server. The screen can set it, and never gets it back. */
export function ServerKey({ host, onChange }: { host: string; onChange: () => void }) {
  const [has, setHas] = useState(false);
  const [typed, setTyped] = useState('');

  useEffect(() => {
    setTyped('');
    void invoke<boolean>('server_has_key', { endpoint: host }).then(setHas);
  }, [host]);

  const save = async (key: string) => {
    try {
      await invoke('server_key_set', { endpoint: host, key });
      setTyped('');
      setHas(!!key);
      onChange();
    } catch (e) {
      toast.error('The key was not saved', { description: String(e) });
    }
  };

  return (
    <Setting id="key" control={has ? undefined : 'setting-server-key'} below>
      {has ? (
        <div className="flex items-center justify-between gap-4 text-sm">
          <span>A key is saved for this address.</span>
          <Button variant="outline" size="sm" onClick={() => void save('')}>
            Remove
          </Button>
        </div>
      ) : (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) void save(typed.trim());
          }}
        >
          <Input
            id="setting-server-key"
            type="password"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Paste the key"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
          <Button type="submit" variant="outline" disabled={!typed.trim()}>
            Save
          </Button>
        </form>
      )}
      {(has || typed) && open(host) && (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          This address starts with http, so the key travels unprotected. Others on your network could read it.
        </p>
      )}
    </Setting>
  );
}
