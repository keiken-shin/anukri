import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Play } from '@/components/icons';
import { AnukriCat } from '@/components/brand/AnukriMark';
import { Button } from '@/components/ui/button';
import { useUiStore } from '@/stores/uiStore';
import { Setting, Settings } from './Setting';
import { Updates } from './Updates';

const showLicense = (libraries: boolean) =>
  invoke('open_license', { libraries }).catch((e) => toast.error('Could not open the license', { description: String(e) }));

export function AboutPanel() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    getVersion().then(setVersion, () => setVersion('unknown'));
  }, []);
  return (
    <Settings>
      <Setting id="meaning" below>
        <p className="flex items-baseline gap-3">
          <span lang="sa" className="font-devanagari text-4xl leading-normal font-semibold">
            अनुकृ
          </span>
          <span lang="sa-Latn" className="text-muted-foreground italic">
            anukṛ
          </span>
        </p>
        <dl className="mt-3 grid grid-cols-[4rem_1fr] gap-x-4 gap-y-1 text-sm">
          <dt lang="sa-Latn" className="italic">anu</dt>
          <dd className="text-muted-foreground">after, alongside</dd>
          <dt lang="sa-Latn" className="italic">kṛ</dt>
          <dd className="text-muted-foreground">to do, to make</dd>
        </dl>
        <p className="mt-4 max-w-lg text-sm leading-relaxed">
          First the intent, then the doing. You decide what you want, and Anukri works alongside you.
        </p>
        <p className="mt-4 max-w-lg text-sm leading-relaxed text-muted-foreground">
          The Sanskrit dictionary of Monier-Williams says: "to do afterwards, to follow in doing; to imitate, copy".
        </p>
      </Setting>
      <Setting id="logo" below>
        <div className="flex items-center gap-7">
          <AnukriCat className="-ml-1.5 size-24 shrink-0 text-(--brand-ink) dark:text-foreground" />
          <div className="flex max-w-md flex-col gap-3 text-sm leading-relaxed">
            <p>It is one line. First the line is your book, and then it becomes a cat that stays home with you. One eye sleeps, and the other is open for you.</p>
            <p className="text-muted-foreground">When it is very small, you see only the eyes: a dot and a dash. In Morse code, that is the letter A.</p>
          </div>
        </div>
      </Setting>
      <Setting id="again">
        <Button variant="outline" size="sm" onClick={() => useUiStore.setState({ settingsOpen: false, welcome: true })}>
          <Play />
          Play it again
        </Button>
      </Setting>
      <Setting id="license">
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => showLicense(false)}>
            Read it
          </Button>
          <Button variant="ghost" size="sm" onClick={() => showLicense(true)}>
            Libraries
          </Button>
        </div>
      </Setting>
      <Setting id="version">
        <span className="text-sm tabular-nums">{version}</span>
      </Setting>
      <Updates />
    </Settings>
  );
}
