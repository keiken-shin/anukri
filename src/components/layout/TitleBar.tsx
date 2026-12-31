import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cn } from '@/utils';
import { OverviewIcon, PanelIcon, PlaceBottom, PlaceLeft, PlaceRight, PlaceTop } from '@/components/icons';
import { AnukriMark } from '@/components/brand/AnukriMark';
import { AnukriName } from '@/components/brand/AnukriName';
import { useOverviewShown } from '@/components/chat/Overview';
import { Dot } from '@/components/tabs/parts';
import { usePanelStore } from '@/stores/panelStore';
import { paneShown, tabsHere, useUiStore } from '@/stores/uiStore';

/**
 * Windows only: src-tauri/tauri.windows.conf.json turns the native title bar
 * off, so the app draws its own buttons. macOS and Linux keep their native
 * ones, but the bar itself is drawn everywhere, because it carries the brand.
 */
export const CUSTOM_TITLE_BAR = navigator.userAgent.includes('Windows');

const MOD = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

const PLACE_ICON = { left: PlaceLeft, right: PlaceRight, top: PlaceTop, bottom: PlaceBottom };

/**
 * The strip across the top of the window: the brand and the panel toggles on
 * one side, the window buttons on the other, so they sit on the same line.
 * Everything below it is a sheet; this bar and the gaps around the sheets are
 * the desk. Drag it to move the window, double-click it to maximize.
 */
export function TitleBar({ chat }: { chat?: boolean }) {
  const navigate = useNavigate();
  const { toggleSidebar, toggleOverview, toggleTabs } = useUiStore.getState();
  const overview = useOverviewShown();
  const open = useUiStore((s) => paneShown(s) || s.own);
  const waits = useUiStore((s) => tabsHere(s).tabs.some((t) => t.dot));
  const Tabs = PLACE_ICON[usePanelStore((s) => s.at)];

  return (
    <div
      data-tauri-drag-region={CUSTOM_TITLE_BAR || undefined}
      className="flex h-10 shrink-0 items-center gap-0.5 pl-3 select-none"
    >
      <button
        type="button"
        onClick={() => navigate('/')}
        aria-label="Anukri home"
        data-brand
        className="flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-sidebar-accent"
      >
        <Brand />
      </button>

      <BarButton
        label={`Toggle sidebar (${MOD} B)`}
        onClick={toggleSidebar}
        className="ml-1"
      >
        <PanelIcon side="left" className="size-[18px]" />
      </BarButton>

      {/* The drag area has to be its own element: a button inside a drag
          region does not receive clicks on Windows. */}
      <div data-tauri-drag-region={CUSTOM_TITLE_BAR || undefined} className="h-full flex-1" />

      {chat && (
        <BarButton label={`${overview ? 'Hide' : 'Show'} the overview (${MOD} Shift O)`} pressed={overview} onClick={() => toggleOverview(overview)}>
          <OverviewIcon className="size-[18px]" />
        </BarButton>
      )}
      {chat && (
        <BarButton label={`${open ? 'Hide' : 'Show'} the tabs (${MOD} Shift B)`} pressed={open} onClick={toggleTabs} className="relative mr-1">
          <Tabs className="size-[18px]" />
          {!open && waits && (
            <span className="absolute top-1 right-1 flex">
              <Dot />
            </span>
          )}
        </BarButton>
      )}

      <WindowButtons />
    </div>
  );
}

/** The logo and the name. The first start lands its cat on the same drawing. */
export function Brand() {
  return (
    <>
      <AnukriMark awake className="size-6 shrink-0" />
      <AnukriName className="text-foreground" />
    </>
  );
}

/** Minimize, maximize and close, where the app draws its own. */
export function WindowButtons() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!CUSTOM_TITLE_BAR) return;
    const win = getCurrentWindow();
    const sync = () => {
      win.isMaximized().then(setMaximized).catch(() => {});
    };
    sync();
    const unlisten = win.onResized(sync);
    return () => {
      unlisten.then((off) => off());
    };
  }, []);


  if (!CUSTOM_TITLE_BAR) return null;
  const win = getCurrentWindow();
  return (
    <>
      <CaptionButton label="Minimize" glyph={''} onClick={() => win.minimize()} />
      <CaptionButton label={maximized ? 'Restore' : 'Maximize'} glyph={maximized ? '' : ''} onClick={() => win.toggleMaximize()} />
      <CaptionButton label="Close" glyph={''} onClick={() => win.close()} close />
    </>
  );
}

function BarButton({
  label,
  onClick,
  pressed,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        // `panel-btn` is what the stylesheet watches to move the pane inside
        // the icon. The chip behind it is the same lift a sidebar row gets
        // when you point at it, so a control in the title bar answers the
        // pointer the way every other control in the app does.
        'panel-btn flex size-8 items-center justify-center rounded-md',
        'text-sidebar-foreground transition-colors duration-150 ease-out',
        'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        'focus-visible:bg-sidebar-accent focus-visible:outline-none aria-pressed:bg-foreground/8 aria-pressed:text-foreground',
        className,
      )}
    >
      {children}
    </button>
  );
}

function CaptionButton({
  label,
  glyph,
  onClick,
  close,
}: {
  label: string;
  glyph: string;
  onClick: () => void;
  close?: boolean;
}) {
  return (
    <button
      type="button"
      // Like the native buttons: out of the tab order. Alt+F4 still closes.
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex h-10 w-[46px] cursor-default items-center justify-center font-['Segoe_Fluent_Icons','Segoe_MDL2_Assets'] text-[10px] text-foreground/90 transition-colors duration-100",
        close
          ? 'hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90'
          : 'hover:bg-foreground/[0.06] active:bg-foreground/[0.04]',
      )}
    >
      {glyph}
    </button>
  );
}
