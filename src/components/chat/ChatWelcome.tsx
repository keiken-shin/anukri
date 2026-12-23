import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { MessageSquare } from '@/components/icons';
import { List, ListRow } from '@/components/common/ListRow';
import { COLUMN } from '@/components/common/Page';
import { kindName, kindOf } from '@/components/drafts/kinds';
import { Button } from '@/components/ui/button';
import type { Draft } from '@/stores/draftStore';
import { useProjectStore } from '@/stores/projectStore';
import { useSessionStore } from '@/stores/sessionStore';
import { useUiStore } from '@/stores/uiStore';
import { cn, formatRelativeTime } from '@/utils';

/** `attach`: the prompt is about a file, so the file window opens with it. */
const STARTERS = [
  { label: 'Summarize a document', text: 'Summarize the key decisions in the attached document.', attach: true },
  { label: 'Turn notes into a document', text: 'Draft a technical design document from these notes:\n', attach: false },
  { label: 'Compare two versions', text: 'Compare the two attached versions of the specification and list the changes.', attach: true },
  { label: 'Explain an error', text: 'Explain this error log in plain words:\n', attach: false },
];

const SHOWN = 4;

/**
 * A chat before its first message (T8.13): what was worked on last, to go on
 * with in one click, and a few ways to begin something new.
 */
export function ChatWelcome({ onSuggestion }: { onSuggestion: (text: string, attach: boolean) => void }) {
  const navigate = useNavigate();
  const sessions = useSessionStore((s) => s.sessions);
  const projects = useProjectStore((s) => s.projects);
  const openDraft = useUiStore((s) => s.openDraft);
  const openId = useUiStore((s) => s.draft?.id);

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
      ...sessions.filter((s) => !s.archived && here(s.project_id)).map((chat) => ({ at: chat.updated_at, chat })),
      ...drafts.filter((d) => here(d.project_id)).map((draft) => ({ at: draft.updated_at, draft })),
    ]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, SHOWN);
  }, [sessions, drafts, projects]);

  const place = (id?: string | null) => projects.find((p) => p.id === id)?.name;
  // Someone with chats knows what this is, and does not need it explained again.
  const back = sessions.length > 0;

  return (
    <div className={cn(COLUMN, 'flex flex-1 flex-col justify-center py-10')}>
      <h1 className="page-title mb-2">{back ? 'What is on your mind?' : "Let's get started."}</h1>
      <p className="mb-6 max-w-lg text-[15px] leading-relaxed text-muted-foreground">
        {back
          ? 'Ask anything, or give Anukri something to read.'
          : 'A private place to read, think and write. Ask about your long documents, then write new ones from them. Your chats and documents are stored on this computer.'}
      </p>

      <div className="flex flex-wrap gap-2">
        {STARTERS.map((s) => (
          <Button key={s.label} variant="outline" size="sm" className="font-normal" onClick={() => onSuggestion(s.text, s.attach)}>
            {s.label}
          </Button>
        ))}
      </div>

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
    </div>
  );
}
