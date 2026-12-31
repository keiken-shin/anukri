import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Setting, Settings } from './Setting';

const KEYS: [string, string[]][] = [
  ['New chat', ['Ctrl', 'N']],
  ['Find a chat, a workspace or a draft', ['Ctrl', 'K']],
  ['Say it instead of typing, and again when you are done', ['Ctrl', 'M']],
  ['Send your message', ['Enter']],
  ['A new line in your message', ['Shift', 'Enter']],
  ['Save the latest answer as Word, or the open draft', ['Ctrl', 'S']],
  ['The next source, and the one before', ['J', 'K']],
  ['Show or hide the overview', ['Ctrl', 'Shift', 'O']],
  ['Show or hide the tabs', ['Ctrl', 'Shift', 'B']],
  ['Search this chat, in a new tab', ['Ctrl', 'T']],
  ['Work notes', ['Ctrl', 'Shift', 'N']],
  ['Graph', ['Ctrl', 'Shift', 'G']],
  ['Make the tabs large, or small again', ['Ctrl', 'Shift', '\\']],
  ['Close a window or a panel, or stop talking', ['Esc']],
  ['Settings', ['Ctrl', ',']],
];

export function ShortcutsPanel() {
  return (
    <Settings>
      <Setting id="keys" below>
        <dl className="-mt-2 flex flex-col divide-y text-sm">
          {KEYS.map(([what, keys]) => (
            <div key={what} className="flex items-center justify-between gap-6 py-2.5">
              <dt className="text-muted-foreground">{what}</dt>
              <dd>
                <KbdGroup>
                  {keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </KbdGroup>
              </dd>
            </div>
          ))}
        </dl>
      </Setting>
    </Settings>
  );
}
