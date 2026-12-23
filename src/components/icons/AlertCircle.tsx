import { icon, soft, RING } from './base';

export const AlertCircle = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M12 8.3v4.2M12 15.7v.01" />
  </>,
);
