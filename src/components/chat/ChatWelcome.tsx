import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare, Settings, WorkspaceIcon, X } from '@/components/icons';
import { List, ListRow } from '@/components/common/ListRow';
import { COLUMN } from '@/components/common/Page';
import { kindName, kindOf } from '@/components/drafts/kinds';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import type { Draft } from '@/stores/draftStore';
import type { Project } from '@/types';
import { boxKey, INCOGNITO, useBox } from '@/stores/composerStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { frontDraft, useUiStore } from '@/stores/uiStore';
import { cn, formatRelativeTime } from '@/utils';
import { BoxCat } from './BoxCat';
import { greet, nextGreeting, START_PARTS } from './startPage';

/** `attach`: the prompt is about a file, so the file window opens with it. */
const STARTERS = [
  { label: 'Summarize a document', text: 'Summarize the key decisions in the attached document.', attach: true },
  { label: 'Turn notes into a document', text: 'Draft a technical design document from these notes:\n', attach: false },
  { label: 'Compare two versions', text: 'Compare the two attached versions of the specification and list the changes.', attach: true },
  { label: 'Explain an error', text: 'Explain this error log in plain words:\n', attach: false },
];

const SHOWN = 4;

/** Asked once, here, where the name is used. An X, and it never asks again. */
function AskName() {
  const update = useSettingsStore((s) => s.updateSetting);
  const [name, setName] = useState('');
  return (
    <form
      className="mx-auto mt-6 flex w-full max-w-sm items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await update('user_name', name.trim());
        await update('ask_name', false);
      }}
    >
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={40}
        placeholder="What should Anukri call you?"
        aria-label="What should Anukri call you?"
        autoComplete="off"
        spellCheck={false}
        className="h-8"
      />
      {name.trim() && (
        <Button type="submit" size="sm">
          Save
        </Button>
      )}
      <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => update('ask_name', false)} title="Do not ask again" aria-label="Do not ask again">
        <X />
      </Button>
    </form>
  );
}

/** What this page shows, changed while you look at it. */
export function StartChoices() {
  const { settings, updateSetting } = useSettingsStore();
  const openSettings = useUiStore((s) => s.openSettings);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" title="Choose what shows here" aria-label="Choose what shows here">
          <Settings />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Show here</DropdownMenuLabel>
        {START_PARTS.map(({ key, label }) => (
          <DropdownMenuCheckboxItem
            key={key}
            checked={settings[key]}
            onCheckedChange={(v) => updateSetting(key, v)}
            // Stays open, so you can change more than one.
            onSelect={(e) => e.preventDefault()}
          >
            {label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openSettings('you')}>{settings.user_name ? 'Change your name' : 'Add your name'}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A chat before its first message (T8.13, T8.26): a greeting, the box, and the
 * cat on it. What was worked on last and a few ways to begin can be added.
 */
export function ChatWelcome({
  incognito,
  onSuggestion,
  children,
}: {
  incognito: boolean;
  onSuggestion: (text: string, attach: boolean) => void;
  /** The message box. */
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const sessions = useSessionStore((s) => s.sessions);
  const projects = useProjectStore((s) => s.projects);
  const openDraft = useUiStore((s) => s.openDraft);
  const openId = useUiStore((s) => frontDraft(s)?.id);
  const { settings, loaded } = useSettingsStore();
  const [greeting] = useState(() => nextGreeting(new Date().getHours()));
  const typed = useBox(incognito ? INCOGNITO : boxKey()).value.length;

  const [drafts, setDrafts] = useState<Draft[]>([]);
  useEffect(() => {
    let live = true;
    invoke<Draft[]>('list_drafts', { projectId: null, kind: null, query: null })
      .then((d) => live && setDrafts(d))
      .catch((e) => console.error('Could not read the drafts:', e));
    return () => {
      live = false;
    };
  }, []);

  const last = useMemo(() => {
    const away = new Set(projects.filter((p) => p.archived).map((p) => p.id));
    const here = (projectId?: string | null) => !projectId || !away.has(projectId);
    return [
      ...(settings.start_chats ? sessions : []).filter((s) => !s.archived && here(s.project_id)).map((chat) => ({ at: chat.updated_at, chat })),
      ...(settings.start_drafts ? drafts : []).filter((d) => here(d.project_id)).map((draft) => ({ at: draft.updated_at, draft })),
    ]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, SHOWN);
  }, [sessions, drafts, projects, settings.start_chats, settings.start_drafts]);

  const workspaces = useMemo(() => {
    const used = (p: Project) => p.last_opened_at ?? p.updated_at;
    return settings.start_workspaces
      ? projects
          .filter((p) => !p.archived)
          .map((p) => ({ ...p, at: used(p) }))
          .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
          .slice(0, SHOWN)
      : [];
  }, [projects, settings.start_workspaces]);

  const place = (id?: string | null) => projects.find((p) => p.id === id)?.name;
  // Someone with chats knows what this is, and does not need it explained again.
  const back = sessions.length > 0;

  // Not the defaults first and your own choices a moment later.
  if (!loaded) return null;

  return (
    <div className={cn(COLUMN, 'flex flex-1 flex-col justify-center pt-16 pb-10')}>
      {/* The space below the title is the cat's: it also runs there. */}
      <h1 className="page-title mb-16 text-center break-words">
        {greet(incognito ? 'Just between us{}.' : back ? greeting : 'Welcome{}.', settings.user_name)}
      </h1>
      <div className="relative">
        {settings.start_cat && <BoxCat asleep={incognito} typed={typed} />}
        {children}
      </div>

      {incognito ? (
        <p className="mx-auto mt-6 max-w-md text-center text-sm leading-relaxed text-muted-foreground">
          Anukri does not keep this chat, and it does not use your notes here. The chat is deleted when you end it or close Anukri.
        </p>
      ) : (
        <>
          {!back && (
            <p className="mx-auto mt-6 max-w-md text-center text-sm leading-relaxed text-muted-foreground">
              Ask anything, or give Anukri something to read. Your chats and documents are stored on this computer.
            </p>
          )}
          {settings.ask_name && !settings.user_name && <AskName />}

          {settings.start_ideas && (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {STARTERS.map((s) => (
                <Button key={s.label} variant="outline" size="sm" className="font-normal" onClick={() => onSuggestion(s.text, s.attach)}>
                  {s.label}
                </Button>
              ))}
            </div>
          )}

          {last.length > 0 && (
            <section className="mt-10">
              <h2 className="section-label mb-3">Pick up where you left off</h2>
              <List>
                {last.map((r) =>
                  'chat' in r ? (
                    <ListRow
                      key={r.chat.id}
                      icon={MessageSquare}
                      title={r.chat.title}
                      detail={place(r.chat.project_id)}
                      end={`${formatRelativeTime(r.at)} ago`}
                      onOpen={() => navigate(`/chat/${r.chat.id}`)}
                    />
                  ) : (
                    <ListRow
                      key={r.draft.id}
                      icon={kindOf(r.draft.kind).icon}
                      title={r.draft.title}
                      detail={['Draft', kindName(r.draft), place(r.draft.project_id)].filter(Boolean).join(' · ')}
                      end={`${formatRelativeTime(r.at)} ago`}
                      active={openId === r.draft.id}
                      onOpen={() => openDraft({ id: r.draft.id })}
                    />
                  ),
                )}
              </List>
            </section>
          )}

          {workspaces.length > 0 && (
            <section className="mt-10">
              <h2 className="section-label mb-3">Your workspaces</h2>
              <List>
                {workspaces.map((w) => (
                  <ListRow
                    key={w.id}
                    icon={WorkspaceIcon}
                    title={w.name}
                    detail={w.description}
                    end={`${formatRelativeTime(w.at)} ago`}
                    onOpen={() => navigate(`/workspaces/${w.id}`)}
                  />
                ))}
              </List>
            </section>
          )}
        </>
      )}
      {/* The middle of the page looks low, so the box stands a little higher. */}
      <div className="h-[6vh] shrink-0" />
    </div>
  );
}
