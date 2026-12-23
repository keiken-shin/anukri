import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useSettingsStore } from '@/stores/settingsStore';
import type { AccentSetting, ThemeSetting } from '@/types';
import { Setting, Settings } from './Setting';

// Swatches show the light-theme accent, the color people know each one by.
const ACCENTS: { value: AccentSetting; label: string; swatch: string }[] = [
  { value: 'neel', label: 'Neel', swatch: '#33387f' },
  { value: 'peacock', label: 'Peacock', swatch: '#1e5c63' },
  { value: 'graphite', label: 'Graphite', swatch: '#2a2d33' },
];

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as Windows' },
];

/** The app in small. Its own colors, because it shows a theme that is not on. */
function Mini({ dark }: { dark: boolean }) {
  const [desk, sheet, ink, soft] = dark ? ['#0d1017', '#171a21', '#e6e3dc', '#3a3f4b'] : ['#ecebe7', '#fdfcfa', '#20242e', '#d8d5cd'];
  return (
    <span className="flex h-full w-full shrink-0 gap-1 p-1.5" style={{ background: desk }}>
      <span className="flex w-1/4 flex-col gap-1 rounded-[3px] p-1" style={{ background: sheet }}>
        {[80, 60, 70].map((w) => (
          <span key={w} className="h-0.5 rounded-full" style={{ width: `${w}%`, background: soft }} />
        ))}
      </span>
      <span className="flex flex-1 flex-col gap-1.5 rounded-[3px] p-1.5" style={{ background: sheet }}>
        <span className="h-1 w-1/2 rounded-full" style={{ background: ink }} />
        <span className="h-0.5 w-5/6 rounded-full" style={{ background: soft }} />
        <span className="h-0.5 w-2/3 rounded-full" style={{ background: soft }} />
        <span className="mt-auto h-2 w-full rounded-[3px] border" style={{ borderColor: soft }} />
      </span>
    </span>
  );
}

export function ThemePicker() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <ToggleGroup
      type="single"
      spacing={3}
      value={settings.theme}
      onValueChange={(v) => v && updateSetting('theme', v as ThemeSetting)}
      aria-label="Theme"
      className="grid w-full max-w-lg grid-cols-3"
    >
      {THEMES.map((t) => (
        <ToggleGroupItem
          key={t.value}
          value={t.value}
          className="group/theme h-auto flex-col gap-2 p-0 font-normal hover:bg-transparent data-[state=on]:bg-transparent data-[state=on]:font-medium"
        >
          <span
            aria-hidden
            className="relative flex h-20 w-full overflow-hidden rounded-lg border group-hover/theme:border-muted-foreground/50 group-data-[state=on]/theme:border-primary group-data-[state=on]/theme:ring-2 group-data-[state=on]/theme:ring-primary/30"
          >
            <Mini dark={t.value === 'dark'} />
            {t.value === 'system' && (
              <span className="absolute inset-0 [clip-path:polygon(60%_0,100%_0,100%_100%,40%_100%)]">
                <Mini dark />
              </span>
            )}
          </span>
          {t.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function AccentPicker() {
  const { settings, updateSetting } = useSettingsStore();
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={settings.accent}
      onValueChange={(v) => v && updateSetting('accent', v as AccentSetting)}
      aria-label="Accent"
    >
      {ACCENTS.map((a) => (
        <ToggleGroupItem key={a.value} value={a.value} className="gap-2 px-3">
          <span className="size-3.5 rounded-full ring-1 ring-black/10 ring-inset dark:ring-white/30" style={{ background: a.swatch }} />
          {a.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function AppearancePanel() {
  return (
    <Settings>
      <Setting id="theme" below>
        <ThemePicker />
      </Setting>

      <Setting id="accent">
        <AccentPicker />
      </Setting>
    </Settings>
  );
}
