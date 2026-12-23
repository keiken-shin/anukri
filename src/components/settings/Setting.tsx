import type { ReactNode } from 'react';
import { cn } from '@/utils';
import { SETTINGS, type SettingId } from './settings';

/**
 * One setting: what it is on the left and its control on the right, or with
 * `below`, the control under it over the full width. Its words come from
 * `settings.ts`.
 */
export function Setting({
  id,
  control,
  below,
  extra,
  children,
}: {
  id: SettingId;
  /** The id of the control, when it is one that a label can name. */
  control?: string;
  below?: boolean;
  /** Stands across from the title when the control is below. */
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const { title, about } = SETTINGS[id] as { title: string; about?: string };
  const Title = control ? 'label' : 'h3';
  // The light of a found setting needs room at the sides. The line between two
  // settings does not, so it is on the outside.
  return (
    <div className="py-2">
      <section
        data-setting={id}
        className={cn('-mx-3 rounded-lg px-3 py-3', !below && 'flex items-center justify-between gap-8')}
      >
        <div className="min-w-0">
          <div className="flex min-h-5 items-center justify-between gap-4">
            <Title {...(control ? { htmlFor: control } : {})} className="text-sm font-medium">
              {title}
            </Title>
            {below && extra}
          </div>
          {about && <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">{about}</p>}
        </div>
        {children && <div className={below ? 'mt-4' : 'shrink-0'}>{children}</div>}
      </section>
    </div>
  );
}

/** The settings of one part, with a thin line between them. */
export function Settings({ children }: { children: ReactNode }) {
  return <div className="flex flex-col divide-y border-t">{children}</div>;
}
