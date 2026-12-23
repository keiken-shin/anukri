import { icon, soft, RING } from './base';

export const Info = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M12 11.5v4M12 8.3v.01" />
  </>,
);
