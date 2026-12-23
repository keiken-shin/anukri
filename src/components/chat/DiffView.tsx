import { cn } from '@/utils';

/** A git patch, one box per file, with added and removed lines in color. */
export function DiffView({ patch }: { patch: string }) {
  const files = patch.split(/^(?=diff --git )/m).filter((f) => f.trim());
  return (
    <div className="mt-2 flex max-h-96 flex-col gap-2 overflow-auto">
      {files.map((file, i) => {
        const lines = file.replace(/\n$/, '').split('\n');
        const name = lines[0].match(/ b\/(.+)$/)?.[1] ?? '';
        const from = lines.findIndex((l) => l.startsWith('@@'));
        return (
          <div key={i} className="shrink-0 overflow-hidden rounded-md border">
            <p className="border-b bg-muted/60 px-3 py-1.5 font-mono text-xs">{name}</p>
            <pre className="overflow-x-auto py-1 font-mono text-xs leading-relaxed">
              {from < 0 ? (
                <span className="px-3 text-muted-foreground">Not text, so the lines cannot be shown.</span>
              ) : (
                <code className="block w-max min-w-full">
                  {lines.slice(from).map((l, n) => {
                    if (l.startsWith('\\')) return null;
                    const kind = l[0];
                    if (l.startsWith('@@'))
                      return (
                        <span key={n} className="block bg-muted/40 px-3 text-muted-foreground">
                          Line {l.match(/\+(\d+)/)?.[1]}
                          {l.replace(/^@@.*?@@/, '')}
                        </span>
                      );
                    return (
                      <span
                        key={n}
                        className={cn('block px-3', kind === '+' && 'bg-success/15', kind === '-' && 'bg-destructive/10')}
                      >
                        <span
                          className={cn(
                            'mr-2 inline-block w-2 select-none',
                            kind === '+' && 'text-success',
                            kind === '-' && 'text-destructive',
                          )}
                        >
                          {kind}
                        </span>
                        {l.slice(1)}
                      </span>
                    );
                  })}
                </code>
              )}
            </pre>
          </div>
        );
      })}
    </div>
  );
}
