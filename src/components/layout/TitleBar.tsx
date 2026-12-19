import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cn } from '@/utils';
import { PanelIcon } from '@/components/icons/Panel';
import { AnukriMark } from '@/components/brand/AnukriMark';
import { useUiStore } from '@/stores/uiStore';

/**
 * Windows only: src-tauri/tauri.windows.conf.json turns the native title bar
 * off, so the app draws its own buttons. macOS and Linux keep their native
 * ones, but the bar itself is drawn everywhere, because it carries the brand.
 */
export const CUSTOM_TITLE_BAR = navigator.userAgent.includes('Windows');

const MOD = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

/**
 * The strip across the top of the window: the brand and the panel toggles on
 * one side, the window buttons on the other, so they sit on the same line.
 * Everything below it is a sheet; this bar and the gaps around the sheets are
 * the desk. Drag it to move the window, double-click it to maximize.
 */
export function TitleBar({ showGraphToggle }: { showGraphToggle?: boolean }) {
  const [maximized, setMaximized] = useState(false);
  const navigate = useNavigate();
  const { toggleSidebar, graphPanelOpen, toggleGraphPanel } = useUiStore();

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

  const win = () => getCurrentWindow();

  return (
    <div
      data-tauri-drag-region={CUSTOM_TITLE_BAR || undefined}
      className="flex h-10 shrink-0 items-center gap-0.5 pl-3 select-none"
    >
      <button
        type="button"
        onClick={() => navigate('/')}
        aria-label="Anukri home"
        className="flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-sidebar-accent"
      >
        <AnukriMark className="size-6 shrink-0" />
        <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">anukri</span>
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

      {showGraphToggle && (
        <BarButton
          label={graphPanelOpen ? 'Hide knowledge graph' : 'Show knowledge graph'}
          onClick={toggleGraphPanel}
          className="mr-1"
        >
          <PanelIcon side="right" className="size-[18px]" />
        </BarButton>
      )}

      {CUSTOM_TITLE_BAR && (
        <>
          <CaptionButton label="Minimize" glyph={''} onClick={() => win().minimize()} />
          <CaptionButton
            label={maximized ? 'Restore' : 'Maximize'}
            glyph={maximized ? '' : ''}
            onClick={() => win().toggleMaximize()}
          />
          <CaptionButton label="Close" glyph={''} onClick={() => win().close()} close />
        </>
      )}
    </div>
  );
}

function BarButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        // `panel-btn` is what the stylesheet watches to move the pane inside
        // the icon. The chip behind it is the same lift a sidebar row gets
        // when you point at it, so a control in the title bar answers the
        // pointer the way every other control in the app does.
        'panel-btn flex size-8 items-center justify-center rounded-md',
        'text-sidebar-foreground transition-colors duration-150 ease-out',
        'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        'focus-visible:bg-sidebar-accent focus-visible:outline-none',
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
