import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useSettingsStore } from '@/stores/settingsStore';

/** An address as it is compared: `http://localhost:1234/v1/` is `127.0.0.1:1234`. */
const plain = (at: string) =>
  at.replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/\/v1$/, '').replace(/^(localhost|\[::1\])/, '127.0.0.1');

export interface Server {
  name: string;
  at: string;
}

/**
 * The other model servers that run on this computer (`find_servers` in
 * core/provider/mod.rs). `again`: look again when it changes, or every few seconds.
 */
export function useServers(again?: unknown, every?: number): Server[] {
  const host = useSettingsStore((s) => s.settings.ollama_host);
  const [found, setFound] = useState<Server[]>([]);
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const list = await invoke<[string, string][]>('find_servers').catch(() => []);
      if (!gone) setFound(list.map(([name, at]) => ({ name, at })));
    };
    void look();
    const timer = every ? setInterval(look, every) : undefined;
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [again, every]);
  return found.filter((s) => plain(s.at) !== plain(host));
}
