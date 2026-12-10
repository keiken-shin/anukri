import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, MessageSquare, Trash2, Pin } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { useSessionStore } from '@/stores/sessionStore';
import { useConfirmStore } from '@/stores/confirmStore';
import { formatRelativeTime, cn } from '@/utils';
import type { Session } from '@/types';
import { Button } from '@/components/ui/button';

export function SessionsPage() {
  const navigate = useNavigate();
  const { sessions, fetchSessions, deleteSession, updateSession } = useSessionStore();

  useEffect(() => { fetchSessions(); }, [fetchSessions]);

  const handleOpen = (session: Session) => {
    navigate(`/chat/${session.id}`);
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const yes = await useConfirmStore.getState().confirm({
      title: 'Delete Session',
      message: 'Are you sure you want to delete this session? This action cannot be undone.',
      kind: 'warning',
    });
    if (yes) {
      await deleteSession(id);
    }
  };

  const handlePin = async (e: React.MouseEvent, session: Session) => {
    e.stopPropagation();
    await updateSession(session.id, { is_pinned: !session.is_pinned });
  };

  return (
    <div className="px-12 py-12 max-w-4xl">
      <PageHeader
        label="Archive"
        title="Sessions"
        description="Conversations you've had, kept locally. Open one to pick up where you left off."
      />

      <div className="divide-y divide-border">
        {sessions.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            No sessions yet. Start a new chat to begin.
          </div>
        ) : (
          sessions.map((session) => (
            <div
              key={session.id}
              onClick={() => handleOpen(session)}
              className="group -mx-3 flex cursor-pointer items-center gap-4 rounded-lg px-3 py-3.5 transition-colors hover:bg-accent"
            >
              {/* Icon */}
              <MessageSquare className="size-4 shrink-0 text-zinc-400" />

              {/* Content */}
              <div className="flex-1 min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium text-foreground">
                    {session.title}
                  </span>
                  {session.tag && (
                    <Badge tag={session.tag}>{session.tag}</Badge>
                  )}
                </div>
              </div>

              {/* Meta */}
              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <div className="font-mono text-xs text-muted-foreground">
                    {session.model_id?.split(':')[0] || '—'}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {formatRelativeTime(session.updated_at)} ago
                  </div>
                </div>

                {/* Action buttons (show on hover) */}
                <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={(e) => handlePin(e, session)}
                    className={cn('size-7', session.is_pinned ? 'text-primary' : 'text-muted-foreground')}
                    title={session.is_pinned ? 'Unpin' : 'Pin'}
                    aria-label={session.is_pinned ? 'Unpin' : 'Pin'}
                  >
                    <Pin className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={(e) => handleDelete(e, session.id)}
                    className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title="Delete"
                    aria-label="Delete"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>

                <ChevronRight className="size-4 text-zinc-400" />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
