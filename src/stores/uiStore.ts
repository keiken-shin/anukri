import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import type { Attachment } from '@/types';
import { softly } from '@/utils/softly';
import { beside, usePanelStore, type Side } from './panelStore';
import { draftCame, EMPTY, keyOf, moveTab, openTab, pickTab, shutTab, tabOn, type OpenDraft, type OpenFile, type Place, type Proof, type Tab, type Want } from './tabs';

export type { OpenDraft, OpenFile, Proof } from './tabs';

export interface UiStore {
  /** The first start is on the screen. Null until it is known if this person is new. */
  welcome: boolean | null;
  searchOpen: boolean;
  /** The line for a new step of the plan is open. */
  addingStep: boolean;
  sidebarCollapsed: boolean;
  settingsOpen: boolean;
  settingsTab: string;
  /** The quick look at the notes, and the workspace they are from. */
  notes: { projectId?: string } | null;
  /** Pictures over the whole window, and which one is shown. */
  pictures: { files: Attachment[]; at: number } | null;

  /** The page whose tabs are shown, by its address. */
  place: string;
  /** The tabs of each page, until the app closes. */
  places: Record<string, Place>;
  /** The tabs cover the page beside them. */
  wide: boolean;
  /** The tabs are in a window of their own. */
  own: boolean;
  /** The page has room for the chat, the tabs and the overview side by side. */
  roomy: boolean;

  openSearch: () => void;
  closeSearch: () => void;
  toggleSearch: () => void;
  setAddingStep: (open: boolean) => void;
  openNotes: (projectId?: string) => void;
  closeNotes: () => void;
  openPictures: (files: Attachment[], at: number) => void;
  closePictures: () => void;
  toggleSidebar: () => void;
  openSettings: (tab?: string) => void;
  closeSettings: () => void;
  toggleSettings: () => void;

  /** Another page is on the screen. */
  setPlace: (path: string) => void;
  /** The first message made a chat out of the empty page: what is open goes along. */
  carryTabs: (to: string) => void;
  openTab: (kind: 'new' | 'notes' | 'graph' | 'docs') => void;
  openDraft: (d: OpenDraft, place?: string) => void;
  openFile: (f: OpenFile, page?: number) => void;
  openProof: (p: Proof) => void;
  /** Move to the claim before or after this one. Stops at the ends. */
  stepProof: (by: 1 | -1) => void;
  /** The claim, read from the page after a step. */
  setClaim: (claim: string) => void;
  closeProof: () => void;
  pickTab: (id: string) => void;
  shutTab: (id: string) => void;
  moveTab: (id: string, to: string) => void;
  /** A run wrote a draft. */
  draftWritten: (id: string, place: string) => void;
  /** It was deleted. */
  forgetDraft: (id: string) => void;
  /** The two buttons in the title bar. `overview`: it is on the screen now. */
  toggleOverview: (shown: boolean) => void;
  showOverview: () => void;
  toggleTabs: () => void;
  toggleWide: () => void;
  putTabs: (at: Side) => void;
  toOwnWindow: () => void;
  /** Someone closed it. */
  ownWindowGone: () => void;
}

/** Pages with tabs beside them. */
export const hasTabs = (path: string) => /^\/(chat|drafts|workspaces\/)/.test(path);
export const isChat = (path: string) => path.startsWith('/chat');

const placeOf = (s: UiStore): Place => s.places[s.place] ?? EMPTY;
export const tabsHere = placeOf;
/** The tabs are on this page, not in their own window. */
export const paneShown = (s: UiStore) => !s.own && placeOf(s).pane;
/** The tab a person looks at, in this window or in the other one. */
export const frontTab = (s: UiStore): Tab | undefined => (s.own || placeOf(s).pane ? tabOn(placeOf(s)) : undefined);
export const frontDraft = (s: UiStore): OpenDraft | null => {
  const t = frontTab(s);
  return t?.kind === 'draft' ? t.draft : null;
};
export const frontProof = (s: UiStore): Proof | null => {
  const t = frontTab(s);
  return (t?.kind === 'draft' || t?.kind === 'file') && t.proof ? t.proof : null;
};
export const frontFileKey = (s: UiStore): string | null => {
  const t = frontTab(s);
  return t?.kind === 'file' ? (t.file.objectId ?? t.file.id) : null;
};

/** What the page looks like. Only a change of this moves the sheets, and moves them softly. */
const shape = (s: UiStore) => {
  const p = usePanelStore.getState();
  return [paneShown(s), s.wide, s.own, p.at, p.overview, placeOf(s).back].join();
};

export const useUiStore = create<UiStore>((set, get) => {
  /** Change the page in one step. The old picture is taken first, so it is there a moment later. */
  const change = (next: (s: UiStore) => Partial<UiStore>, panel?: Partial<Pick<ReturnType<typeof usePanelStore.getState>, 'at' | 'overview'>>) => {
    const run = () => {
      if (panel) usePanelStore.setState(panel);
      set(next(get()));
    };
    const will = { ...get(), ...next(get()) };
    const moves = panel || shape(will) !== shape(get());
    if (moves) softly(run);
    else run();
  };
  /** Change the tabs of one page. */
  const here = (f: (p: Place, place: string) => Place, at = get().place) => (s: UiStore) => ({ places: { ...s.places, [at]: f(s.places[at] ?? EMPTY, at) } });
  const show = (want: Want, at?: string) => {
    change((s) => {
      const next = here((p, place) => openTab(p, want, !isChat(place)), at)(s);
      return s.wide && !placeOf(s).pane ? { ...next, wide: false } : next;
    });
    if (get().own) void invoke('focus_tabs_window').catch(console.error);
  };
  const proofTab = (p: Proof): Want => {
    const s = p.sources.find((x) => x.n === p.n)!;
    return { kind: 'file', file: { id: s.object_id, objectId: s.object_id, name: s.file }, proof: p, passing: true };
  };

  return {
    welcome: null,
    searchOpen: false,
    addingStep: false,
    sidebarCollapsed: false,
    settingsOpen: false,
    settingsTab: 'appearance',
    notes: null,
    pictures: null,
    place: '',
    places: {},
    wide: false,
    own: false,
    roomy: false,

    openSearch: () => set({ searchOpen: true }),
    closeSearch: () => set({ searchOpen: false }),
    toggleSearch: () => set((state) => ({ searchOpen: !state.searchOpen })),
    setAddingStep: (open) => set({ addingStep: open }),
    openNotes: (projectId) => set({ notes: { projectId } }),
    closeNotes: () => set({ notes: null }),
    openPictures: (files, at) => set({ pictures: { files, at } }),
    closePictures: () => set({ pictures: null }),
    toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
    openSettings: (tab) => set((s) => ({ settingsOpen: true, settingsTab: tab ?? s.settingsTab })),
    closeSettings: () => set({ settingsOpen: false }),
    toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),

    setPlace: (path) =>
      set((s) => {
        if (!hasTabs(path) || path === s.place) return {};
        // The empty page always starts empty.
        const { '/chat': _, ...rest } = s.places;
        return { place: path, places: s.place === '/chat' ? rest : s.places, wide: false };
      }),
    carryTabs: (to) => set((s) => ({ places: { ...s.places, [to]: s.places['/chat'] ?? EMPTY } })),
    openTab: (kind) => show({ kind }),
    openDraft: (d, place) => show({ kind: 'draft', draft: d }, place),
    openFile: (f, page) => show({ kind: 'file', file: f, page: page ? { n: page, at: Date.now() } : undefined }),
    openProof: (p) => (p.inDraft ? change(here((x) => ({ ...x, tabs: x.tabs.map((t) => (t.id === x.on ? ({ ...t, proof: p } as Tab) : t)) }))) : show(proofTab(p))),
    stepProof: (by) => {
      const p = frontProof(get());
      const next = p?.sources[p.sources.findIndex((s) => s.n === p.n) + by];
      if (next) get().openProof({ ...p!, n: next.n, claim: undefined });
    },
    setClaim: (claim) => set(here((p) => ({ ...p, tabs: p.tabs.map((t) => (t.id === p.on && 'proof' in t && t.proof ? ({ ...t, proof: { ...t.proof, claim } } as Tab) : t)) }))),
    closeProof: () => {
      const t = frontTab(get());
      if (!t || !frontProof(get())) return;
      // A tab that was only there for the passage goes with it.
      if (t.passing) get().shutTab(t.id);
      else set(here((p) => ({ ...p, tabs: p.tabs.map((x) => (x.id === t.id ? ({ ...x, proof: undefined } as Tab) : x)) })));
    },
    pickTab: (id) => set(here((p) => pickTab(p, id))),
    shutTab: (id) => change((s) => {
      const next = here((p) => shutTab(p, id))(s);
      return next.places[s.place].tabs.length ? next : { ...next, wide: false };
    }),
    moveTab: (id, to) => set(here((p) => moveTab(p, id, to))),
    draftWritten: (id, place) => set(here((p) => draftCame(p, id), place)),
    forgetDraft: (id) =>
      change((s) => ({
        places: Object.fromEntries(
          Object.entries(s.places).map(([k, p]) => {
            const t = p.tabs.find((x) => keyOf(x) === keyOf({ kind: 'draft', draft: { id } }));
            return [k, t ? shutTab(p, t.id) : p];
          }),
        ),
      })),

    // The overview and the tabs share the place at the right. They stand side
    // by side only when the page has room for both.
    toggleOverview: (shown) => (shown ? change(here((p) => ({ ...p, asked: false, ...(p.back && { pane: true, back: false }) })), { overview: false }) : get().showOverview()),
    showOverview: () =>
      change((s) => {
        const gives = !sideBySide(s) && paneShown(s);
        return { ...here((p) => ({ ...p, asked: true, ...(gives && { pane: false, back: true }) }))(s), wide: false };
      }, { overview: true }),
    toggleTabs: () => {
      if (get().own) return void invoke('focus_tabs_window').catch(console.error);
      const p = placeOf(get());
      if (!p.pane && !p.tabs.length) return get().openTab('new');
      change((s) => ({ ...here((x) => ({ ...x, pane: !x.pane, back: false }))(s), wide: false }));
    },
    toggleWide: () => change((s) => ({ wide: !s.wide })),
    putTabs: (at) => {
      const was = get().own;
      change((s) => ({ ...(was ? here((p) => ({ ...p, pane: true }))(s) : {}), wide: false, own: false }), { at });
      if (was) void invoke('close_tabs_window').catch(console.error);
    },
    toOwnWindow: () => {
      change(() => ({ own: true, wide: false }));
      invoke('open_tabs_window').catch((e) => {
        change(() => ({ own: false }));
        toast.error('Could not open a new window', { description: String(e) });
      });
    },
    // "Put back" closes it too, and has set `own` before.
    ownWindowGone: () => get().own && change((s) => ({ ...here((p) => ({ ...p, pane: false }))(s), own: false })),
  };
});

/** The overview and the tabs fit beside each other, or do not meet at all. */
export const sideBySide = (s: UiStore) => s.own || s.roomy || !beside(usePanelStore.getState().at);
