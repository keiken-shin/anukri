import type { SVGProps } from 'react';

/**
 * Our own icons, drawn to sit with the rest of the app rather than next to
 * it. Lucide is sharp and technical: 2px strokes, small corner radii, open
 * shapes. These are rounder and softer, with a solid pane rather than a
 * dividing line, so the control reads as a piece of furniture being moved
 * instead of a diagram of a layout.
 *
 * Everything is drawn in a 24x24 box and coloured with `currentColor`, the
 * same contract lucide uses, so an icon can be swapped either way without
 * touching the component around it.
 */

type PanelIconProps = SVGProps<SVGSVGElement> & {
  /** Which side the pane grows towards when the button is hovered. */
  side?: 'left' | 'right';
};

/**
 * At rest the pane is a thin bar against its own side of the frame. Reach for
 * the button and it widens into the full pane, so the icon acts out what the
 * click is about to do before the click happens.
 *
 * The two shapes are set in CSS, not here, because the change belongs to the
 * button being hovered rather than to this component's state. The geometry
 * and the timing live together in `index.css` under `.panel-icon-pane`; the
 * attributes below are the resting shape, for anything that reads the file
 * without the stylesheet.
 */
export function PanelIcon({ side = 'left', ...props }: PanelIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <rect
        x="3.4"
        y="4.4"
        width="17.2"
        height="15.2"
        rx="4.6"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <rect
        className={`panel-icon-pane ${side === 'left' ? 'pane-left' : 'pane-right'}`}
        x={side === 'left' ? 6.3 : 15.8}
        y="7.4"
        width="1.9"
        height="9.2"
        rx="0.95"
        fill="currentColor"
      />
    </svg>
  );
}
