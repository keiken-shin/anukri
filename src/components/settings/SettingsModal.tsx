import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Cpu, Home, Info, Keyboard, MessageSquare, PersonIcon, Search, Shield, SoundIcon, Sun, Users, X, type Icon } from '@/components/icons';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePersonaStore } from '@/stores/personaStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { AboutPanel } from './AboutPanel';
import { AppearancePanel } from './AppearancePanel';
import { ChatPanel } from './ChatPanel';
import { leaveEditor } from './editor';
import { ModelsPanel } from './ModelsPanel';
import { PersonasPanel } from './PersonasPanel';
import { PrivacyPanel } from './PrivacyPanel';
import { findSettings, SECTIONS, SETTINGS, type SectionId, type SettingId } from './settings';
import { ShortcutsPanel } from './ShortcutsPanel';
import { StartPanel } from './StartPanel';
import { YouPanel } from './YouPanel';
import { VoicePanel } from './VoicePanel';
import { softly } from '@/utils/softly';

const PARTS: Record<SectionId, { icon: Icon; panel: () => React.ReactNode }> = {
  appearance: { icon: Sun, panel: AppearancePanel },
  you: { icon: PersonIcon, panel: YouPanel },
  start: { icon: Home, panel: StartPanel },
  chat: { icon: MessageSquare, panel: ChatPanel },
  personas: { icon: Users, panel: PersonasPanel },
  models: { icon: Cpu, panel: ModelsPanel },
  voice: { icon: SoundIcon, panel: VoicePanel },
  privacy: { icon: Shield, panel: PrivacyPanel },
  shortcuts: { icon: Keyboard, panel: ShortcutsPanel },
  about: { icon: Info, panel: AboutPanel },
};
const IDS = Object.keys(SECTIONS) as SectionId[];
const GROUPS = [...new Set(IDS.map((id) => SECTIONS[id].group))];

export function SettingsModal() {
  const { settingsOpen, closeSettings } = useUiStore();
  const { personas, fetchPersonas } = usePersonaStore();
  const activeTab = useUiStore((s) => s.settingsTab);
  const setTab = (id: string) => useUiStore.setState({ settingsTab: id });
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const hits = findSettings(typed);

  useEffect(() => {
    if (settingsOpen && personas.length === 0) fetchPersonas();
    if (!settingsOpen) setTyped('');
  }, [settingsOpen, personas.length, fetchPersonas]);

  // Open the part, and when it is drawn, show the setting: in view, lit for a
  // moment, and with the keyboard on it.
  const go = async (id: SettingId) => {
    if (!(await leaveEditor())) return;
    flushSync(() => {
      setTab(SETTINGS[id].section);
      setTyped('');
    });
    requestAnimationFrame(() => {
      const el = panel.current?.querySelector<HTMLElement>(`[data-setting="${id}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.classList.remove('lit');
      void el.offsetWidth; // starts the light again when it is the same setting
      el.classList.add('lit');
      el.querySelector<HTMLElement>('input, [role=switch], [role=slider], [role=combobox], [role=radio], button')?.focus({ preventScroll: true });
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === 'Enter' && hits[at]) {
      e.preventDefault();
      void go(hits[at]);
    }
  };

  return (
    <Dialog open={settingsOpen} onOpenChange={async (open) => !open && (await leaveEditor()) && closeSettings()}>
      <DialogContent
        className="flex h-[88vh] max-h-[820px] gap-0 overflow-hidden p-0 sm:max-w-[min(64rem,calc(100%-3rem))]"
        // The first Esc takes back the search, the next one closes.
        onEscapeKeyDown={(e) => {
          if (!typed) return;
          e.preventDefault();
          setTyped('');
        }}
      >
        <DialogDescription className="sr-only">Changes are saved as you make them.</DialogDescription>
        <Tabs value={activeTab} onValueChange={async (id) => (await leaveEditor()) && softly(() => setTab(id), 'settings')} orientation="vertical" className="flex w-full flex-row gap-0">
          <div className="flex w-60 shrink-0 flex-col border-r bg-sidebar px-3 pt-5 pb-4">
            <DialogTitle className="mb-3 px-2 text-lg font-semibold">Settings</DialogTitle>
            <InputGroup className="mb-3 h-8 bg-card">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setAt(0);
                }}
                onKeyDown={onKeyDown}
                placeholder="Find a setting"
                role="combobox"
                aria-label="Find a setting"
                aria-expanded={!!typed.trim()}
                aria-controls="found-settings"
                aria-activedescendant={hits[at] && `found-${hits[at]}`}
                spellCheck={false}
                className="text-sm"
              />
              {typed && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" onClick={() => setTyped('')} aria-label="Clear the search">
                    <X />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>

            {typed.trim() ? (
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
                <ul id="found-settings" role="listbox" aria-label="Settings found" className="flex flex-col gap-0.5">
                  {hits.map((id, i) => {
                    const { icon: PartIcon } = PARTS[SETTINGS[id].section];
                    return (
                      <li
                        key={id}
                        id={`found-${id}`}
                        role="option"
                        aria-selected={i === at}
                        ref={(el) => {
                          if (i === at) el?.scrollIntoView({ block: 'nearest' });
                        }}
                        onMouseMove={() => i !== at && setAt(i)}
                        onClick={() => void go(id)}
                        className={cn('flex cursor-pointer gap-2.5 rounded-md px-2 py-1.5', i === at && 'bg-sidebar-accent')}
                      >
                        <PartIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0">
                          <span className="block text-sm leading-snug">{SETTINGS[id].title}</span>
                          <span className="block text-xs text-muted-foreground">{SECTIONS[SETTINGS[id].section].title}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {hits.length === 0 && (
                  <p role="status" className="px-2 py-2 text-sm break-words text-muted-foreground">
                    No setting for "{typed.trim()}". Try another word, such as "dark" or "model".
                  </p>
                )}
              </div>
            ) : (
              <TabsList className="h-auto min-h-0 w-full flex-1 flex-col items-stretch justify-start gap-0.5 overflow-x-hidden overflow-y-auto bg-transparent p-0">
                {GROUPS.map((group) => (
                  <div key={group} role="presentation" className="mb-3 flex flex-col gap-0.5">
                    <span aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
                      {group}
                    </span>
                    {IDS.filter((id) => SECTIONS[id].group === group).map((id) => {
                      const { icon: PartIcon } = PARTS[id];
                      return (
                        <TabsTrigger
                          key={id}
                          value={id}
                          className="h-8 flex-none justify-start gap-2.5 rounded-md border-0 px-2 text-sm font-normal text-sidebar-foreground shadow-none hover:bg-sidebar-accent data-[state=active]:bg-sidebar-accent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none"
                        >
                          <PartIcon />
                          {SECTIONS[id].title}
                        </TabsTrigger>
                      );
                    })}
                  </div>
                ))}
              </TabsList>
            )}
          </div>

          <div ref={panel} data-stage="settings" className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
            {IDS.map((id) => {
              const { panel: Panel } = PARTS[id];
              return (
                <TabsContent key={id} value={id} className="mx-auto max-w-2xl px-10 pt-8 pb-10">
                  <h2 className="text-[1.375rem] leading-tight font-semibold tracking-tight">{SECTIONS[id].title}</h2>
                  <p className="mt-1.5 mb-6 text-sm text-muted-foreground">{SECTIONS[id].about}</p>
                  <Panel />
                </TabsContent>
              );
            })}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
