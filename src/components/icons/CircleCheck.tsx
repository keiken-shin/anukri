import { icon, soft, RING } from './base';

export const CircleCheck = icon(
  <>
    <circle cx="12" cy="12" r="7.9" {...soft} opacity={0.16} />
    {RING}
    <path d="M8.7 12.4l2.3 2.3c1.4-2.3 2.7-3.8 4.4-5.1" />
  </>,
);
