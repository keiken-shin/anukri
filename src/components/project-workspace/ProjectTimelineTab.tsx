import { useMemo } from 'react';
import { Clock } from '@/components/icons';
import { useNavigate } from 'react-router-dom';
import type { Session } from '@/types';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';

interface ProjectTimelineTabProps {
  projectSessions: Session[];
}

export function ProjectTimelineTab({ projectSessions }: ProjectTimelineTabProps) {
  const navigate = useNavigate();

  // Group sessions by created date for the timeline.
  const timeline = useMemo(() => {
    const byDay: Record<string, typeof projectSessions> = {};
    [...projectSessions]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .forEach((s) => {
        const day = new Date(s.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
        (byDay[day] ||= []).push(s);
      });
    return Object.entries(byDay);
  }, [projectSessions]);

  return (
    <div className="mx-auto w-full max-w-3xl px-10 py-8">
      {timeline.length === 0 ? (
        <Empty className="border border-dashed py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Clock />
            </EmptyMedia>
            <EmptyTitle className="text-sm">Nothing here yet</EmptyTitle>
            <EmptyDescription className="text-xs">Each chat in this project appears here on the day it started.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        timeline.map(([day, daySessions]) => (
          <section key={day} className="mb-6">
            <h2 className="section-label mb-2">{day}</h2>
            <ItemGroup className="gap-1 border-l-2 pl-3">
              {daySessions.map((s) => (
                <Item key={s.id} asChild size="sm" className="hover:bg-accent">
                  <button type="button" onClick={() => navigate(`/chat/${s.id}`)}>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="w-full truncate font-normal">{s.title}</ItemTitle>
                    </ItemContent>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {new Date(s.created_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                </Item>
              ))}
            </ItemGroup>
          </section>
        ))
      )}
    </div>
  );
}