import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useSettingsStore } from '@/stores/settingsStore';

/** An address as it is compared: `http://localhost:1234/v1/` is `127.0.0.1:1234`. */
const plain = (at: string) =>
  at.replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/\/v1$/, '').replace(/^(localhost|\[::1\])/, '127.0.0.1');

export interface Server {
  name: string;
  at: string;
  /** It asks for a key, and has none or a wrong one from us. */
  wantsKey: boolean;
}

/** On this computer, so nobody else can listen, and its graphics card counts. */
export const isHere = (at: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(at);

/** Someone on the same network can read what goes to this address. */
export const isOpenAddress = (at: string) => /^http:/i.test(at) && !isHere(at);

/** The model servers on this computer, or at an address as a person types it. */
export async function findServers(typed?: string): Promise<Server[]> {
  const list = await invoke<{ name: string; at: string; wants_key: boolean }[]>('find_servers', { typed });
  return list.map(({ name, at, wants_key }) => ({ name, at, wantsKey: wants_key }));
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
      const list = await findServers().catch(() => []);
      if (!gone) setFound(list);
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
