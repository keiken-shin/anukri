import type { ComponentType, ReactNode, SVGProps } from 'react';

/**
 * The app's own icons (T7.17).
 *
 * One hand for all of them: a 24x24 box, a 1.6 line with round ends, corners
 * as round as the shape allows, and at most one soft filled shape that says
 * where to look. They hint at a thing and do not draw it. An icon small enough
 * to be a sign, such as a chevron or a tick, is a line only.
 *
 * Coloured with `currentColor`. A class on the icon can fill it (`fill-current`).
 */
export type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const icon = (shapes: ReactNode): Icon =>
  function AppIcon(props) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        {shapes}
      </svg>
    );
  };

/** The soft filled shape. */
const soft = { fill: 'currentColor', stroke: 'none', opacity: 0.32 } as const;

const PAGE = <rect x="5" y="3.8" width="14" height="16.4" rx="4.4" />;
const FOLDER = (
  <path d="M3.8 9.2V8.4c0-1.8 1.2-3 3-3h1.9c.8 0 1.5.3 2 .9l.6.7c.4.4.9.6 1.4.6h4.5c1.8 0 3 1.2 3 3v5c0 1.8-1.2 3-3 3H6.8c-1.8 0-3-1.2-3-3z" />
);
const RING = <circle cx="12" cy="12" r="7.9" />;
const BUBBLE = (
  <path d="M12 4.8c4.7 0 8 2.9 8 6.8s-3.3 6.8-8 6.8c-.9 0-1.8-.1-2.6-.3-.9.8-2.2 1.3-3.7 1.4.5-.8.8-1.7.8-2.5-1.6-1.3-2.5-3.2-2.5-5.4 0-3.9 3.3-6.8 8-6.8z" />
);

// ── places ────────────────────────────────────────────────────────────────────

export const WorkspaceIcon = icon(
  <>
    <rect x="4" y="8.5" width="16" height="11" rx="4.2" />
    <path d="M7.5 5.2h9" />
    <rect x="7.2" y="12" width="9.6" height="4.2" rx="2.1" {...soft} />
  </>,
);
export const MemoryIcon = icon(
  <>
    <path d="M12 19.5c-4.4 0-7.5-3-7.5-7.2S7.6 4.5 12 4.5s7.5 3.2 7.5 7.3" />
    <circle cx="12" cy="12" r="3.4" {...soft} />
  </>,
);
export const GraphIcon = icon(
  <>
    <circle cx="7" cy="8" r="3.2" {...soft} />
    <circle cx="7" cy="8" r="3.2" />
    <circle cx="17.3" cy="10.3" r="2.5" />
    <circle cx="10.5" cy="17.6" r="2.5" />
    <path d="M10.1 8.6l4.7 1.1M8.1 11l1.5 4.3" />
  </>,
);
export const DraftsIcon = icon(
  <>
    {PAGE}
    <path d="M9 9.2h6M9 12.8h3.4" />
    <circle cx="14.8" cy="15.6" r="1.8" {...soft} />
  </>,
);
export const Settings = icon(
  <>
    <path d="M5 8.5h8M17.5 8.5H19M5 15.5h1.5M11 15.5h8" />
    <circle cx="15.2" cy="8.5" r="2.3" {...soft} />
    <circle cx="15.2" cy="8.5" r="2.3" />
    <circle cx="8.8" cy="15.5" r="2.3" {...soft} />
    <circle cx="8.8" cy="15.5" r="2.3" />
  </>,
);
/** A workspace that shares what it knows. */
export const SharedIcon = icon(
  <>
    <circle cx="9" cy="12" r="5.2" />
    <circle cx="15" cy="12" r="5.2" />
    <path d="M12 7.8a5.2 5.2 0 0 1 0 8.4 5.2 5.2 0 0 1 0-8.4z" {...soft} />
  </>,
);
/** A workspace that keeps to itself. */
export const IsolatedIcon = icon(
  <>
    {RING}
    <circle cx="12" cy="12" r="3.4" {...soft} />
  </>,
);

// ── signs ─────────────────────────────────────────────────────────────────────

export const Plus = icon(
  <>
    <circle cx="12" cy="12" r="4.4" {...soft} />
    <path d="M12 5.5v13M5.5 12h13" />
  </>,
);
export const X = icon(<path d="M7 7l10 10M17 7L7 17" />);
export const Check = icon(<path d="M5.8 12.7l3.9 3.9c3-4.6 5.4-7.1 8.7-9.3" />);
export const ChevronDown = icon(<path d="M6.8 9.8c1.7 2.2 3.4 3.8 5.2 4.9 1.8-1.1 3.5-2.7 5.2-4.9" />);
export const ChevronUp = icon(<path d="M6.8 14.2c1.7-2.2 3.4-3.8 5.2-4.9 1.8 1.1 3.5 2.7 5.2 4.9" />);
export const ChevronRight = icon(<path d="M9.8 6.8c2.2 1.7 3.8 3.4 4.9 5.2-1.1 1.8-2.7 3.5-4.9 5.2" />);
export const ChevronLeft = icon(<path d="M14.2 6.8c-2.2 1.7-3.8 3.4-4.9 5.2 1.1 1.8 2.7 3.5 4.9 5.2" />);
export const ArrowUp = icon(<path d="M12 18.5v-13M6.5 10.8c2.2-1.3 4-3 5.5-5.3 1.5 2.3 3.3 4 5.5 5.3" />);
export const ArrowDown = icon(<path d="M12 5.5v13M6.5 13.2c2.2 1.3 4 3 5.5 5.3 1.5-2.3 3.3-4 5.5-5.3" />);
export const ArrowLeft = icon(<path d="M18.5 12h-13M10.8 6.5c-1.3 2.2-3 4-5.3 5.5 2.3 1.5 4 3.3 5.3 5.5" />);
export const MoreHorizontal = icon(
  <g fill="currentColor" stroke="none">
    <circle cx="6.4" cy="12" r="1.5" />
    <circle cx="12" cy="12" r="1.5" />
    <circle cx="17.6" cy="12" r="1.5" />
  </g>,
);
export const Circle = icon(<circle cx="12" cy="12" r="8" />);
export const Square = icon(<rect x="5.5" y="5.5" width="13" height="13" rx="4" />);
export const Loader = icon(
  <>
    <circle cx="12" cy="12" r="7.5" opacity="0.25" />
    <path d="M12 4.5a7.5 7.5 0 0 1 7.5 7.5" />
  </>,
);

// ── notes ─────────────────────────────────────────────────────────────────────

export const Info = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M12 11.5v4M12 8.3v.01" />
  </>,
);
export const AlertCircle = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M12 8.3v4.2M12 15.7v.01" />
  </>,
);
export const TriangleAlert = icon(
  <>
    <path d="M9.3 6.1c1.2-2.1 4.2-2.1 5.4 0l4.7 8.3c1.2 2.1-.3 4.7-2.7 4.7H7.3c-2.4 0-3.9-2.6-2.7-4.7z" />
    <path d="M12 9.3v3.6M12 15.8v.01" />
  </>,
);
export const CircleCheck = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M8.7 12.4l2.3 2.3c1.4-2.3 2.7-3.8 4.4-5.1" />
  </>,
);
export const CircleX = icon(
  <>
    {RING}
    <path d="M9.4 9.4l5.2 5.2M14.6 9.4l-5.2 5.2" />
  </>,
);
const SHIELD = <path d="M12 4c2 1.3 4.2 2 6.6 2.1.3 6-1.7 10.7-6.6 13.9-4.9-3.2-6.9-7.9-6.6-13.9C7.8 6 10 5.3 12 4z" />;
export const Shield = icon(
  <>
    {SHIELD}
    <circle cx="12" cy="11.5" r="2.8" {...soft} />
  </>,
);
export const ShieldQuestion = icon(
  <>
    {SHIELD}
    <path d="M10 9.9c.2-1.2 1-1.9 2.1-1.9 1.2 0 2.1.8 2.1 1.9 0 1.5-2.1 1.7-2.1 3.1M12.1 15.5v.01" />
  </>,
);

// ── chats ─────────────────────────────────────────────────────────────────────

export const MessageSquare = icon(
  <>
    {BUBBLE}
    <circle cx="12" cy="11.6" r="2.4" {...soft} />
  </>,
);
export const MessageSquareQuote = icon(
  <>
    {BUBBLE}
    <path d="M9.3 10.2h5.4M9.3 13h3" />
  </>,
);
export const SquarePen = icon(
  <>
    <path d="M12.5 5H9C6.5 5 5 6.5 5 9v6c0 2.5 1.5 4 4 4h6c2.5 0 4-1.5 4-4v-3.5" />
    <path d="M17 4.9a1.7 1.7 0 0 1 2.4 2.4l-5.7 5.7-3 .7.7-3z" />
  </>,
);
export const Quote = icon(
  <>
    <circle cx="8.3" cy="13.7" r="2.9" {...soft} />
    <circle cx="16.3" cy="13.7" r="2.9" {...soft} />
    <path d="M5.4 13.7c0-3.3 1.2-5.5 3.6-6.7M13.4 13.7c0-3.3 1.2-5.5 3.6-6.7" />
    <circle cx="8.3" cy="13.7" r="2.9" />
    <circle cx="16.3" cy="13.7" r="2.9" />
  </>,
);
export const GitBranch = icon(
  <>
    <circle cx="7.5" cy="6.8" r="2.3" />
    <circle cx="7.5" cy="17.2" r="2.3" />
    <circle cx="16.7" cy="8.8" r="2.3" {...soft} />
    <circle cx="16.7" cy="8.8" r="2.3" />
    <path d="M7.5 9.1v5.8M16.7 11.1c0 2.7-2.3 3.8-4.7 3.9-1.3.1-2.2.4-2.8.9" />
  </>,
);

// ── things to do ──────────────────────────────────────────────────────────────

export const Search = icon(
  <>
    <circle cx="11" cy="11" r="6.3" />
    <circle cx="11" cy="11" r="2.8" {...soft} />
    <path d="M16 16l3.2 3.2" />
  </>,
);
export const Pencil = icon(
  <>
    <path d="M15.3 5.7a2.1 2.1 0 0 1 3 3L9.5 17.5l-4 1 1-4z" />
    <circle cx="16.8" cy="7.2" r="2.1" {...soft} />
  </>,
);
export const Trash2 = icon(
  <>
    <path d="M5.5 7.5h13M9.5 7.3c0-1.9.9-2.8 2.5-2.8s2.5.9 2.5 2.8" />
    <path d="M7 7.7l.6 8.4c.2 2.2 1.3 3.4 3.3 3.4h2.2c2 0 3.1-1.2 3.3-3.4l.6-8.4" />
    <rect x="10.2" y="10.7" width="3.6" height="5.2" rx="1.8" {...soft} />
  </>,
);
export const Copy = icon(
  <>
    <rect x="9" y="9" width="10.5" height="10.5" rx="3.4" />
    <path d="M15 6.3C14.6 5.1 13.6 4.5 12 4.5H7.9c-2.2 0-3.4 1.2-3.4 3.4V12c0 1.6.6 2.6 1.8 3" />
  </>,
);
export const Paperclip = icon(
  <path d="M18.6 11.3l-6.5 6.5a4 4 0 0 1-5.7-5.7l6.8-6.8a2.7 2.7 0 0 1 3.8 3.8l-6.6 6.6a1.3 1.3 0 0 1-1.9-1.9l5.8-5.8" />,
);
export const Download = icon(
  <>
    <path d="M12 4.8v9M8.3 10.7c1.5.9 2.7 2 3.7 3.5 1-1.5 2.2-2.6 3.7-3.5" />
    <path d="M5 15.8c.2 2.4 1.5 3.4 4 3.4h6c2.5 0 3.8-1 4-3.4" />
  </>,
);
export const Undo2 = icon(<path d="M8.7 5.5C7.5 7 6.3 8 4.8 8.8c1.5.8 2.7 1.8 3.9 3.3M5.2 8.8h8.6c3.2 0 5.4 2 5.4 4.9s-2.2 4.9-5.4 4.9H9.5" />);
export const RotateCcw = icon(
  <>
    <path d="M5.6 9.5A7.2 7.2 0 1 1 5 13.6" />
    <path d="M5.3 5.3c-.2 1.6-.1 2.9.3 4.2 1.4.3 2.7.2 4.2-.2" />
  </>,
);
export const RefreshCw = icon(
  <>
    <path d="M5.1 11A7 7 0 0 1 17.6 7.8M18.9 13A7 7 0 0 1 6.4 16.2" />
    <path d="M18.2 4.6c.1 1.3 0 2.3-.4 3.4-1.2.2-2.2.1-3.4-.2M5.8 19.4c-.1-1.3 0-2.3.4-3.4 1.2-.2 2.2-.1 3.4.2" />
  </>,
);
/** Put the ideas in order. */
export const ArrangeIcon = icon(
  <>
    <rect x="4.5" y="4.5" width="6.3" height="6.3" rx="2.6" />
    <rect x="13.2" y="4.5" width="6.3" height="6.3" rx="2.6" {...soft} />
    <rect x="4.5" y="13.2" width="6.3" height="6.3" rx="2.6" {...soft} />
    <rect x="13.2" y="13.2" width="6.3" height="6.3" rx="2.6" />
  </>,
);
export const Sparkles = icon(
  <>
    <path d="M10.5 5.5c.7 3.7 2.3 5.3 6 6-3.7.7-5.3 2.3-6 6-.7-3.7-2.3-5.3-6-6 3.7-.7 5.3-2.3 6-6z" />
    <circle cx="17.8" cy="6.2" r="1.7" {...soft} />
    <circle cx="17.5" cy="17.5" r="1.3" {...soft} />
  </>,
);
export const Scissors = icon(
  <>
    <circle cx="7" cy="7.5" r="2.5" />
    <circle cx="7" cy="16.5" r="2.5" />
    <path d="M9.2 8.8l9.3 6.7M9.2 15.2l9.3-6.7" />
  </>,
);
export const Play = icon(<path d="M8 7.3c0-1.7 1.7-2.7 3.2-1.9l6.7 4.3c1.7 1 1.7 3.5 0 4.6l-6.7 4.3C9.7 19.4 8 18.4 8 16.7z" />);
export const Pin = icon(
  <>
    <path d="M9 4.8h6M9.7 5v4.3c0 1.2-2.5 2-2.5 4.4h9.6c0-2.4-2.5-3.2-2.5-4.4V5M12 13.9v5.3" />
    <circle cx="12" cy="11.3" r="1.7" {...soft} />
  </>,
);
export const PinOff = icon(
  <>
    <path d="M9 4.8h6M9.7 8.5v.8c0 1.2-2.5 2-2.5 4.4h7.5M14.3 5v4.3c0 .7.8 1.3 1.5 2M12 13.9v5.3" />
    <path d="M5 5l14 14" />
  </>,
);
export const Maximize2 = icon(<path d="M13.8 5.3h2.1c1.9 0 2.8.9 2.8 2.8v2.1M10.2 18.7H8.1c-1.9 0-2.8-.9-2.8-2.8v-2.1M18.2 5.8l-4.7 4.7M5.8 18.2l4.7-4.7" />);
export const Minimize2 = icon(<path d="M18.7 10.5h-2.4c-1.9 0-2.8-.9-2.8-2.8V5.3M5.3 13.5h2.4c1.9 0 2.8.9 2.8 2.8v2.4M14 10l4.7-4.7M10 14l-4.7 4.7" />);
export const ExternalLink = icon(
  <>
    <path d="M11 5.3H9C6.5 5.3 5 6.8 5 9.3V15c0 2.5 1.5 4 4 4h5.7c2.5 0 4-1.5 4-4v-2" />
    <path d="M14.5 4.9c1.8.3 3.1.3 4.6 0 .3 1.5.3 2.8 0 4.6M18.7 5.3L12 12" />
  </>,
);
export const Eye = icon(
  <>
    <path d="M3.9 12c1.9-3.8 4.7-5.7 8.1-5.7s6.2 1.9 8.1 5.7c-1.9 3.8-4.7 5.7-8.1 5.7S5.8 15.8 3.9 12z" />
    <circle cx="12" cy="12" r="2.6" {...soft} />
  </>,
);
export const ListPlus = icon(
  <>
    <path d="M5 7.5h11M5 12h7M5 16.5h5M16.5 12.8v6M13.5 15.8h6" />
  </>,
);
export const ListChecks = icon(
  <path d="M12.5 8H19M12.5 16H19M4.8 8.2l1.5 1.5c.9-1.5 1.700-2.5 2.800-3.300M4.8 16.200l1.5 1.5c.9-1.5 1.700-2.5 2.800-3.300" />,
);
export const Wrench = icon(
  <path d="M14.6 5.2a4.2 4.2 0 0 0-4.9 5.6l-4.3 4.3a2.2 2.2 0 0 0 3.1 3.1l4.3-4.3a4.2 4.2 0 0 0 5.6-4.9l-2.3 2.2-2.9-.9-.8-2.8z" />,
);
export const PanelRightClose = icon(
  <>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="4.6" />
    <rect x="13.8" y="7.4" width="3.9" height="9.2" rx="1.9" {...soft} />
    <path d="M8 9.5c1.1.8 1.9 1.6 2.5 2.5-.6.9-1.4 1.7-2.5 2.5" />
  </>,
);
export const PanelLeft = icon(
  <>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="4.6" />
    <rect x="6.3" y="7.4" width="3.9" height="9.2" rx="1.9" {...soft} />
  </>,
);

// ── files ─────────────────────────────────────────────────────────────────────

export const FileText = icon(
  <>
    {PAGE}
    <path d="M9 9.2h6M9 12.5h6M9 15.8h2.8" />
  </>,
);
export const FileType = icon(
  <>
    {PAGE}
    <path d="M9.2 9.5h5.6M12 9.5v5.5" />
  </>,
);
export const FileDown = icon(
  <>
    {PAGE}
    <path d="M12 8.3v6.2M9.5 12.2c1 .6 1.8 1.4 2.5 2.4.7-1 1.5-1.8 2.5-2.4" />
  </>,
);
export const FileDiff = icon(
  <>
    {PAGE}
    <path d="M9.5 9.8h5M12 7.3v5M9.5 15.7h5" />
  </>,
);
export const FileCode = icon(
  <>
    {PAGE}
    <path d="M10.2 9.7c-.9.7-1.5 1.5-1.9 2.3.4.8 1 1.6 1.9 2.3M13.8 9.7c.9.7 1.5 1.5 1.9 2.3-.4.8-1 1.6-1.9 2.3" />
  </>,
);
export const ArchiveIcon = icon(
  <>
    <rect x="3.8" y="5" width="16.4" height="4.6" rx="2.3" {...soft} />
    <rect x="3.8" y="5" width="16.4" height="4.6" rx="2.3" />
    <path d="M5.6 9.6v6c0 2.2 1.3 3.5 3.5 3.5h5.8c2.2 0 3.5-1.3 3.5-3.5v-6M10.2 13.2h3.6" />
  </>,
);
export const RestoreIcon = icon(
  <>
    <rect x="3.8" y="5" width="16.4" height="4.6" rx="2.3" {...soft} />
    <rect x="3.8" y="5" width="16.4" height="4.6" rx="2.3" />
    <path d="M5.6 9.6v6c0 2.2 1.3 3.5 3.5 3.5h5.8c2.2 0 3.5-1.3 3.5-3.5v-6M12 16.4v-4.2M9.9 13.9c.9-.5 1.6-1.1 2.1-1.9.5.8 1.2 1.4 2.1 1.9" />
  </>,
);
export const Folder = icon(
  <>
    {FOLDER}
    <rect x="7.2" y="11.6" width="9.6" height="3.8" rx="1.9" {...soft} />
  </>,
);
export const FolderOpen = icon(
  <>
    <path d="M4 15.5V8.4c0-1.8 1.2-3 3-3h1.7c.8 0 1.5.3 2 .9l.6.7c.4.4.9.6 1.4.6h3.7c1.5 0 2.5.8 2.8 2.2" />
    <path d="M8.9 10.2h9.3c1.7 0 2.6 1.3 2 2.9l-1.2 3.2c-.6 1.6-1.7 2.3-3.3 2.3H6.5c-1.7 0-2.6-1.3-2-2.9l1.1-3.1c.6-1.6 1.7-2.4 3.3-2.4z" />
  </>,
);
export const FolderSearch = icon(
  <>
    {FOLDER}
    <circle cx="11.6" cy="12.6" r="2.2" />
    <path d="M13.3 14.3l1.5 1.4" />
  </>,
);
export const FolderPen = icon(
  <>
    {FOLDER}
    <path d="M13.6 10.7a1.1 1.1 0 0 1 1.6 1.6l-3.7 3.6-2 .5.5-2z" />
  </>,
);
export const Image = icon(
  <>
    <rect x="4.2" y="5" width="15.6" height="14" rx="4.4" />
    <circle cx="9" cy="9.8" r="1.7" {...soft} />
    <path d="M5 16.3c2.3-2.6 4.2-2.9 6.2-.8 1.7-2.9 4.4-3.4 8.2-.5" />
  </>,
);

// ── the rest ──────────────────────────────────────────────────────────────────

export const Globe = icon(
  <>
    {RING}
    <path d="M4.3 12h15.4" />
    <ellipse cx="12" cy="12" rx="3.5" ry="7.9" />
  </>,
);
export const Clock = icon(
  <>
    {RING}
    <path d="M12 7.9V12l2.7 1.8" />
  </>,
);
export const Code2 = icon(<path d="M8.5 7.5C6.7 8.9 5.3 10.4 4.3 12c1 1.6 2.4 3.1 4.2 4.5M15.5 7.5c1.8 1.4 3.2 2.9 4.2 4.5-1 1.6-2.4 3.1-4.2 4.5M13.3 6.5l-2.6 11" />);
export const Cpu = icon(
  <>
    <rect x="6.3" y="6.3" width="11.4" height="11.4" rx="3.8" />
    <circle cx="12" cy="12" r="2.4" {...soft} />
    <path d="M9.7 3.9v2.3M14.3 3.9v2.3M9.7 17.8v2.3M14.3 17.8v2.3M3.9 9.7h2.3M3.9 14.3h2.3M17.8 9.7h2.3M17.8 14.3h2.3" />
  </>,
);
export const Users = icon(
  <>
    <circle cx="9.3" cy="8.7" r="3.2" />
    <path d="M3.9 18.6c.3-3.2 2.3-5 5.4-5s5.1 1.8 5.4 5" />
    <circle cx="16.7" cy="9.7" r="2.3" {...soft} />
    <path d="M16.8 13.7c2 .2 3.2 1.5 3.5 3.7" />
  </>,
);
export const Sun = icon(
  <>
    <circle cx="12" cy="12" r="3.7" {...soft} />
    <circle cx="12" cy="12" r="3.7" />
    <path d="M12 4v1.3M12 18.7V20M4 12h1.3M18.7 12H20M6.3 6.3l.9.9M16.8 16.8l.9.9M6.3 17.7l.9-.9M16.8 7.2l.9-.9" />
  </>,
);
export const Moon = icon(<path d="M19 14.2A7.7 7.7 0 0 1 9.8 5c-3.2.9-5.4 3.6-5.4 7a7.3 7.3 0 0 0 7.5 7.5c3.4 0 6.2-2.1 7.1-5.3z" />);
export const Monitor = icon(
  <>
    <rect x="3.9" y="5" width="16.2" height="11" rx="3.8" />
    <path d="M9 19.3h6" />
    <rect x="7.4" y="8.3" width="9.2" height="4.4" rx="2.2" {...soft} />
  </>,
);
