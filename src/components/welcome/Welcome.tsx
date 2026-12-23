import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Brand, CUSTOM_TITLE_BAR, WindowButtons } from '@/components/layout/TitleBar';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useDark } from '@/hooks/useTheme';
import { useSettingsStore } from '@/stores/settingsStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/utils';
import { Film, PAGES } from './film';
import { HelpPage, LastPage, LookPage, ModelPage, NamePage, Steps } from './pages';
import './welcome.css';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The first start: a film with a cat, and five short pages (T8.23). It lies over the app until it is done. */
export function Welcome() {
  const navigate = useNavigate();
  const { settings, updateSetting } = useSettingsStore();
  const dark = useDark(settings.theme);

  const root = useRef<HTMLDivElement>(null);
  const film = useRef<Film | null>(null);
  const [pages, setPages] = useState<{ key: number; n: number }[]>([]);
  const [opened, setOpened] = useState(false);
  const [bar, setBar] = useState('12vh');
  const [place, setPlace] = useState<DOMRect | null>(null);
  const [gone, setGone] = useState(false);
  const leaving = useRef(false);
  // Replayed from Settings, or for someone new?
  const [first] = useState(!settings.first_start_done);

  useEffect(() => {
    const el = root.current!;
    const find = <T extends HTMLElement>(q: string) => el.querySelector<T>(q)!;
    let key = 0;
    const f = new Film({
      painting: find('.painting'),
      actor: find('.actor'),
      cat: find('.cat'),
      hint: find('.hint'),
      // The film needs the page at once, to see where its title stands.
      mount: (n) => {
        key++;
        flushSync(() => setPages((p) => [...p, { key, n }]));
        return find(`[data-key="${key}"]`);
      },
      unmount: (page) => setPages((p) => p.filter((x) => String(x.key) !== page.dataset.key)),
      bars: setBar,
      opened: () => setOpened(true),
    });
    film.current = f;
    f.start().catch((e) => {
      // Without its pictures there is no film, but there is an app.
      console.error('The first start could not play:', e);
      useUiStore.setState({ welcome: false });
    });
    // The shortcuts of the app wait. The browser still does copy and paste.
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) e.stopPropagation();
    };
    window.addEventListener('keydown', keys, true);
    return () => {
      f.destroy();
      setPages([]);
      window.removeEventListener('keydown', keys, true);
    };
  }, []);

  useEffect(() => film.current?.setLook(dark, settings.accent), [dark, settings.accent]);

  // A page can change its height, and the logo stands on its title.
  useEffect(() => {
    const watch = new ResizeObserver(() => film.current?.measure());
    root.current!.querySelectorAll('.page form').forEach((f) => watch.observe(f));
    return () => watch.disconnect();
  }, [pages]);

  const leave = async (begin: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    try {
      // The start page asks for the name only when nobody asked here.
      if (begin) await updateSetting('ask_name', false);
      await updateSetting('first_start_done', true);
    } catch (e) {
      console.error('Could not save that the first start is done:', e);
    }
    if (begin || first) navigate('/chat');
    const mark = document.querySelector('[data-brand] svg')?.getBoundingClientRect();
    if (mark && begin) await film.current?.finish(mark);
    if (mark) {
      setPlace(mark);
      await pause(begin ? 700 : 0);
    }
    setGone(true);
    await pause(900);
    useUiStore.setState({ welcome: false });
    // After it is off the screen, so the app can take the keyboard again.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('main textarea')?.focus());
  };

  const page = (n: number) => {
    switch (n) {
      case 0:
        return <NamePage onType={(length) => film.current?.wrote(length)} />;
      case 1:
        return <LookPage />;
      case 2:
        return <ModelPage />;
      case 3:
        return <HelpPage />;
      default:
        return <LastPage />;
    }
  };

  return (
    <TooltipProvider>
      <div ref={root} role="dialog" aria-modal="true" aria-label="Welcome to Anukri" className={cn('welcome', gone && 'gone')} style={{ '--bar': bar } as React.CSSProperties}>
        <canvas className="painting" aria-hidden />
        {pages.map(({ key, n }) => (
          <section key={key} data-key={key} data-page={n} className={cn('page', n === PAGES - 1 && 'last')}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (n === PAGES - 1) void leave(true);
                else film.current?.go(n + 1);
              }}
            >
              <div className="body">{page(n)}</div>
              <Steps page={n} count={PAGES} onBack={() => film.current?.go(n - 1)} />
            </form>
          </section>
        ))}
        <canvas className="actor" aria-hidden />
        <button type="button" className="cat" aria-label="The cat. Press Enter to wake it, or to call it back." hidden />
        <div className="hint" aria-hidden>
          Double-click me
        </div>
        <div className="bar top-0" />
        <div className="bar bottom-0" />
        <div className={cn('window', !/^0/.test(bar) && 'on-bar')}>
          <div data-tauri-drag-region={CUSTOM_TITLE_BAR || undefined} className="h-full flex-1" />
          <WindowButtons />
        </div>
        {!place && (
          <Button type="button" variant="ghost" size="sm" className="skip text-muted-foreground" onClick={() => (opened ? void leave(false) : film.current?.skipOpening())}>
            {opened ? 'Skip setup' : 'Skip intro'}
          </Button>
        )}
        {place && (
          <div className="landed" style={{ left: place.left, top: place.top }}>
            <Brand />
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
