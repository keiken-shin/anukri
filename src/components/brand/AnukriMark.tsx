import { cn } from "@/utils";

/**
 * The Anukri mark: a bindu (dot) and a shirorekha (the Devanagari headline)
 * with one stroke hanging from it. The bindu is the intent; the line and the
 * stroke are the writing that follows it.
 * Same drawing as public/anukri-mark.svg and the app icons. Here the tile
 * follows the chosen accent (--brand-ink, a darker shade of it); the files
 * use the darker Neel, the default.
 */
export function AnukriMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn("size-7", className)}
    >
      <rect width="32" height="32" rx="7.5" fill="var(--brand-ink)" />
      {/* A faint edge, only in dark mode, so a dark tile (Graphite) does not melt into the sidebar */}
      <rect x="0.5" y="0.5" width="31" height="31" rx="7" stroke="var(--brand-edge)" />
      <circle cx="8.25" cy="11" r="2.5" fill="var(--brand-paper)" />
      <path
        d="M13 11 H24.5 M17.75 11 V18 C17.75 22.75 21.75 24 24 21.25"
        stroke="var(--brand-paper)"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
