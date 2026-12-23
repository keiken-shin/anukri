import { icon, soft, RING } from './base';

/** A workspace that keeps to itself. */
export const IsolatedIcon = icon(
  <>
    {RING}
    <circle cx="12" cy="12" r="3.4" {...soft} />
  </>,
);
