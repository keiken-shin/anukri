import { useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AlertCircle, ChevronRight } from '@/components/icons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { loadModels } from '@/hooks/useModels';
import { findServers, isOpenAddress, type Server } from '@/hooks/useServers';
import { useSettingsStore } from '@/stores/settingsStore';

const short = (at: string) => at.replace(/^https?:\/\//, '');

/** The row that leads to `OtherServer`. */
export function ElsewhereRow({ again, onClick }: { again: boolean; onClick: () => void }) {
  return (
    <button type="button" className="row" onClick={onClick}>
      <div>
        {again ? 'Use another server' : 'My models run on another computer'}
        <small>{again ? 'On your network, or on this computer.' : 'Ollama, llama.cpp, LM Studio or another one, on your network.'}</small>
      </div>
      <ChevronRight className="size-4 text-muted-foreground" />
    </button>
  );
}

/**
 * Use a model server on another computer. The address is tried first, and
 * saved only when a model server answers there. `children`: the servers on this
 * computer, as the other way out.
 */
export function OtherServer({ onDone, children }: { onDone: () => void; children?: ReactNode }) {
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [several, setSeveral] = useState<Server[]>([]);
  const [locked, setLocked] = useState<Server | null>(null);
  const [key, setKey] = useState('');

  const forget = () => {
    setError(null);
    setSeveral([]);
    setLocked(null);
    setKey('');
  };

  const use = async (s: Server) => {
    setSeveral([]);
    if (s.wantsKey) return setLocked(s);
    await updateSetting('ollama_host', s.at);
    await loadModels();
    onDone();
  };

  const wait = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    wait(async () => {
      if (!typed.trim()) return;
      forget();
      const found = await findServers(typed);
      if (found.length === 1) await use(found[0]);
      else setSeveral(found);
    });

  const unlock = () =>
    wait(async () => {
      if (!locked || !key.trim()) return;
      await invoke('server_key_set', { endpoint: locked.at, key: key.trim() });
      const [now] = await findServers(locked.at);
      if (now.wantsKey) {
        await invoke('server_key_set', { endpoint: locked.at, key: '' });
        throw 'The server does not take this key.';
      }
      await use(now);
    });

  // The page is a form of its own, and Enter there goes to the next page.
  const onEnter = (go: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    go();
  };

  const field = 'h-11 rounded-[11px] bg-card px-4 font-mono text-sm md:text-sm';
  const press = 'h-11 rounded-[11px] px-4';
  return (
    <>
      <h1 tabIndex={-1}>Where do your models run?</h1>
      <p className="lead">Your questions, and the passages that fit them, go to that computer.</p>
      <div className="flex flex-col gap-2.5 text-sm">
        <div className="flex gap-2">
          <Input
            id="welcome-server"
            autoFocus
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              forget();
            }}
            onKeyDown={onEnter(connect)}
            placeholder="192.168.1.20 or http://gpu-pc:8080"
            autoComplete="off"
            spellCheck={false}
            aria-label="Address of that computer"
            className={field}
          />
          <Button type="button" variant={locked ? 'outline' : 'default'} className={press} disabled={busy || !typed.trim()} onClick={connect}>
            {busy && !locked && <Spinner />}
            Connect
          </Button>
        </div>
        {locked && (
          <>
            <label htmlFor="welcome-key">This server asks for a key.</label>
            <div className="flex gap-2">
              <Input
                id="welcome-key"
                autoFocus
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={onEnter(unlock)}
                placeholder="Paste the key"
                autoComplete="off"
                spellCheck={false}
                className={field}
              />
              <Button type="button" className={press} disabled={busy || !key.trim()} onClick={unlock}>
                {busy && <Spinner />}
                Use it
              </Button>
            </div>
          </>
        )}
        {several.map((s) => (
          <button key={s.at} type="button" className="row" disabled={busy} onClick={() => void wait(() => use(s))}>
            <div>
              {s.name === 'Model server' ? 'A model server' : s.name}
              <small>{short(s.at)}</small>
            </div>
            <ChevronRight className="size-4 text-muted-foreground" />
          </button>
        ))}
        {error ? (
          <Alert variant="destructive" className="py-2.5">
            <AlertCircle />
            <AlertDescription>
              <p>{error}</p>
              {!locked && (
                <p className="text-xs leading-relaxed">
                  A model server listens only to its own computer at first. Ollama needs <code>OLLAMA_HOST=0.0.0.0</code>, and llama.cpp needs <code>--host 0.0.0.0</code>. The firewall there
                  must let it through.
                </p>
              )}
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {locked && isOpenAddress(locked.at)
              ? 'The address starts with http, so others on your network could read the key.'
              : 'You do not need the number after the colon when the server uses its usual one.'}
          </p>
        )}
        {children}
        <Button type="button" variant="link" className="h-auto self-start p-0 text-muted-foreground" onClick={onDone}>
          Never mind
        </Button>
      </div>
    </>
  );
}
