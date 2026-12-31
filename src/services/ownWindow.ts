/**
 * The tabs in a window of their own (T11.49).
 *
 * The main window keeps the only truth. It sends what the tabs show to the
 * other window, and that one sends back what a person does there. So nothing
 * must be brought together again when the tabs go back.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { StoreApi } from 'zustand';
import { useComposerStore } from '@/stores/composerStore';
import { useDraftStore } from '@/stores/draftStore';
import { useGraphStore } from '@/stores/graphStore';
import { useRunStore } from '@/stores/runStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';
import { useThings } from './things';
import { readWork } from './work';

/** This is the window of the tabs, not the main one. */
export const OWN = getCurrentWindow().label === 'tabs';

const channel = new BroadcastChannel('anukri-tabs');

/** What the tabs show, by store. Everything in here is plain data. */
const SHOWN = {
  ui: [useUiStore, ['place', 'places', 'own', 'wide']],
  things: [useThings, null],
  drafts: [useDraftStore, ['revision', 'unsaved']],
  settings: [useSettingsStore, ['settings', 'loaded']],
} as unknown as Record<string, [StoreApi<object>, string[] | null]>;

/** What a person can do in the other window. */
const DONE: Record<string, () => object> = { ui: useUiStore.getState, drafts: useDraftStore.getState, composer: useComposerStore.getState };

type Said =
  | { type: 'hello' }
  | { type: 'show'; store: string; data: object }
  | { type: 'do'; store: string; name: string; args: unknown[] }
  | { type: 'read'; chat: string }
  /** The graph has new ideas. */
  | { type: 'learned' };

const say = (m: Said) => channel.postMessage(m);

const partOf = (store: string, state: object): object => {
  const keys = SHOWN[store][1];
  return keys ? Object.fromEntries(keys.map((k) => [k, state[k as keyof typeof state]])) : state;
};

/** These act on the main window, so it comes to the front. */
const THERE = ['openSettings', 'openNotes', 'suggest'];

/** For the main window, once. */
export function serveOwnWindow(): () => void {
  const stops = Object.entries(SHOWN).map(([store, [use]]) =>
    use.subscribe((now, before) => {
      if (!useUiStore.getState().own) return;
      const [a, b] = [partOf(store, now), partOf(store, before)];
      if (Object.keys(a).some((k) => a[k as keyof typeof a] !== b[k as keyof typeof b])) say({ type: 'show', store, data: a });
    }),
  );
  stops.push(useRunStore.subscribe((now, before) => void (now.learned !== before.learned && useUiStore.getState().own && say({ type: 'learned' }))));
  channel.onmessage = ({ data: m }: MessageEvent<Said>) => {
    if (m.type === 'hello') for (const store of Object.keys(SHOWN)) say({ type: 'show', store, data: partOf(store, SHOWN[store][0].getState()) });
    else if (m.type === 'do') {
      (DONE[m.store]() as Record<string, (...args: unknown[]) => void>)[m.name](...m.args);
      if (THERE.includes(m.name)) void invoke('focus_main_window').catch(console.error);
    } else if (m.type === 'read') readWork(m.chat).catch(console.error);
  };
  const gone = listen('tabs-window-gone', () => useUiStore.getState().ownWindowGone());
  return () => {
    stops.forEach((stop) => stop());
    channel.onmessage = null;
    void gone.then((off) => off());
  };
}

/** For the window of the tabs, before it is drawn. */
export function followMainWindow() {
  for (const [store, state] of Object.entries(DONE)) {
    const all = state() as Record<string, unknown>;
    // In place, not with `setState`: that would write the message box to the disk from two windows.
    for (const name of Object.keys(all)) if (typeof all[name] === 'function') all[name] = (...args: unknown[]) => say({ type: 'do', store, name, args });
  }
  channel.onmessage = ({ data: m }: MessageEvent<Said>) => {
    if (m.type === 'show') SHOWN[m.store][0].setState(m.data);
    else if (m.type === 'learned') void useGraphStore.getState().refresh();
  };
  say({ type: 'hello' });
}

/** The work notes were changed. */
export async function readWorkAgain(chat: string) {
  if (OWN) say({ type: 'read', chat });
  else await readWork(chat);
}
