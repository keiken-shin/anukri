import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cn } from '@/utils';

/**
 * Windows only: src-tauri/tauri.windows.conf.json turns the native title bar
 * off, so the app draws its own. macOS and Linux keep their native bar.
 */
export const CUSTOM_TITLE_BAR = navigator.userAgent.includes('Windows');

/**
 * The strip above the page: drag it to move the window, double-click it to
 * maximize. The buttons use the Windows icon font, so they match the system.
 */
export function TitleBar() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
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
    <div data-tauri-drag-region className="flex h-8 shrink-0 justify-end select-none">
      <CaptionButton label="Minimize" glyph={''} onClick={() => win().minimize()} />
      <CaptionButton
        label={maximized ? 'Restore' : 'Maximize'}
        glyph={maximized ? '' : ''}
        onClick={() => win().toggleMaximize()}
      />
      <CaptionButton label="Close" glyph={''} onClick={() => win().close()} close />
    </div>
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
        "flex h-full w-[46px] cursor-default items-center justify-center font-['Segoe_Fluent_Icons','Segoe_MDL2_Assets'] text-[10px] text-foreground/90 transition-colors duration-100",
        close
          ? 'hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90'
          : 'hover:bg-foreground/[0.06] active:bg-foreground/[0.04]',
      )}
    >
      {glyph}
    </button>
  );
}
