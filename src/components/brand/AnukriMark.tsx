import { cn } from '@/utils';

/**
 * The Anukri cat is one line: first it is your book, then it becomes a cat
 * that stays home with you. One eye is open, the other one sleeps.
 *
 * The logo and the app icon are only the eyes, at every size. They are also a
 * dot and a dash, the letter A in Morse code. The whole cat is the ambassador.
 *
 * The same drawings are in public/anukri-mark.svg (the eyes) and
 * docs/design/logo/anukri-cat.svg (the cat). `npm run logo` makes the app
 * icons and the installer pictures from those two, and a check keeps them the same as here.
 */
export function AnukriCat({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" className={cn('size-20', className)}>
      <path
        d="M27.4 25.9H7.4C4.6 25.9 3.4 23.8 3.6 19.6C4 13 8.6 9.6 14 9.6C16 9.6 17.6 9.9 19 10.6L19.9 6.3L23.2 9.2H25.2L28.4 6.3L28.7 12C29.7 16 28.9 20.7 24.8 20.7H10.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M20.5 13.1C21.4 12.7 22.6 13.3 23 14.5C23.4 15.8 22.9 16.9 21.9 17C20.8 17.1 19.9 16 19.8 14.9C19.7 14 19.9 13.4 20.5 13.1Z" />
      <path d="M24.2 14.7C24.9 15.6 26.1 15.5 27.1 14.2C27.4 15 26.6 16.8 25.4 16.9C24.4 16.9 23.8 15.6 24.2 14.7Z" />
    </svg>
  );
}

/** The eyes on a tile. The tile follows the chosen accent (--brand-ink); the files use the darker Neel, the default. */
export function AnukriMark({ className, awake }: { className?: string; /** The open eye blinks now and then, and winks when you point at it. */ awake?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={cn('size-7', className)}>
      <rect width="32" height="32" rx="7.5" fill="var(--brand-ink)" />
      {/* A faint edge, only in dark mode, so a dark tile (Graphite) does not melt into the sidebar */}
      <rect x="0.5" y="0.5" width="31" height="31" rx="7" stroke="var(--brand-edge)" />
      <circle cx="9.2" cy="15.8" r="4.3" fill="var(--brand-paper)" className={awake ? 'awake-eye' : undefined} />
      <path d="M17.5 15.1C18.9 17.7 23.6 17.7 25 15.1" stroke="var(--brand-paper)" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}
