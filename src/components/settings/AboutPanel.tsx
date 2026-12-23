import { getVersion } from '@tauri-apps/api/app';
import { useEffect, useState } from 'react';
import { Setting, Settings } from './Setting';

export function AboutPanel() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    getVersion().then(setVersion, () => setVersion('unknown'));
  }, []);
  return (
    <Settings>
      <Setting id="meaning" below>
        <p className="flex items-baseline gap-3">
          <span lang="sa" className="text-3xl leading-normal">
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
      <Setting id="version">
        <span className="text-sm tabular-nums">{version}</span>
      </Setting>
    </Settings>
  );
}
