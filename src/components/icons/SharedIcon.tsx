import { icon, soft } from './base';

/** A workspace that shares what it knows. */
export const SharedIcon = icon(
  <>
    <circle cx="9" cy="12" r="5.2" />
    <circle cx="15" cy="12" r="5.2" />
    <path d="M12 7.8a5.2 5.2 0 0 1 0 8.4 5.2 5.2 0 0 1 0-8.4z" {...soft} />
  </>,
);
