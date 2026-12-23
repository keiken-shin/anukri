import { IsolatedIcon, SharedIcon } from '@/components/icons';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/utils';

const CHOICES = [
  {
    value: 'shared',
    title: 'Shared',
    help: 'Anukri already knows you here, and what it learns helps in your other chats too.',
    icon: SharedIcon,
  },
  {
    value: 'isolated',
    title: 'Isolated',
    help: 'Starts fresh, with notes and a graph of its own. Nothing comes in, nothing goes out.',
    icon: IsolatedIcon,
  },
];

/** Whether a workspace shares its memory and its graph (T8.2, T8.4). One choice for both. */
export function MemoryScope({ isolated, onChange }: { isolated: boolean; onChange: (isolated: boolean) => void }) {
  return (
    <RadioGroup
      value={isolated ? 'isolated' : 'shared'}
      onValueChange={(v) => onChange(v === 'isolated')}
      aria-label="Should it share what it learns?"
      className="grid-cols-2"
    >
      {CHOICES.map((c) => (
        <label
          key={c.value}
          className={cn(
            'flex cursor-pointer flex-col gap-1 rounded-xl border p-3.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring',
            (c.value === 'isolated') === isolated ? 'border-primary bg-primary/5' : 'hover:bg-accent/50',
          )}
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <c.icon className="size-[18px] text-muted-foreground" />
            {c.title}
            <RadioGroupItem value={c.value} className="ml-auto focus-visible:ring-0" />
          </span>
          <span className="text-xs leading-relaxed text-muted-foreground">{c.help}</span>
        </label>
      ))}
    </RadioGroup>
  );
}
