import type { ComponentType, ReactNode, SVGProps } from 'react';

/**
 * The app's own icons (T7.17). How to draw a new one: docs/design/icons.md.
 *
 * One hand for all of them: a 24x24 box, a 1.6 line with round ends, corners
 * as round as the shape allows, and at most one soft filled shape that says
 * where to look. They hint at a thing and do not draw it. An icon small enough
 * to be a sign, such as a chevron or a tick, is a line only.
 *
 * Coloured with `currentColor`. A class on the icon can fill it (`fill-current`).
 */
export type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export const icon = (shapes: ReactNode): Icon =>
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
export const soft = { fill: 'currentColor', stroke: 'none', opacity: 0.32 } as const;

// Shapes that several icons share.

export const PAGE = <rect x="5" y="3.8" width="14" height="16.4" rx="4.4" />;
export const FOLDER = (
  <path d="M3.8 9.2V8.4c0-1.8 1.2-3 3-3h1.9c.8 0 1.5.3 2 .9l.6.7c.4.4.9.6 1.4.6h4.5c1.8 0 3 1.2 3 3v5c0 1.8-1.2 3-3 3H6.8c-1.8 0-3-1.2-3-3z" />
);
export const RING = <circle cx="12" cy="12" r="7.9" />;
export const BUBBLE = (
  <path d="M12 4.8c4.7 0 8 2.9 8 6.8s-3.3 6.8-8 6.8c-.9 0-1.8-.1-2.6-.3-.9.8-2.2 1.3-3.7 1.4.5-.8.8-1.7.8-2.5-1.6-1.3-2.5-3.2-2.5-5.4 0-3.9 3.3-6.8 8-6.8z" />
);
export const SHIELD = <path d="M12 4c2 1.3 4.2 2 6.6 2.1.3 6-1.7 10.7-6.6 13.9-4.9-3.2-6.9-7.9-6.6-13.9C7.8 6 10 5.3 12 4z" />;
