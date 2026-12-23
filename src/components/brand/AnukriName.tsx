import { cn } from '@/utils';

/**
 * The name, drawn with the round line of the cat. It is a drawing and not a
 * font, so the app has no font that is only for its name. The last line is
 * the dot of the i, and it is thicker. The same drawing is in
 * docs/design/logo/anukri-name.svg, and a check keeps the two the same.
 */
export const NAME_LINES = [
  'M16 17C16 13 13.2 10 9.4 10C5.6 10 2.8 13 2.8 17C2.8 21 5.6 24 9.4 24C13.2 24 16 21 16 17',
  'M16 10.2V23.8',
  'M23.4 10.2V23.8',
  'M23.4 16.4C23.4 12.6 25.8 10 29.1 10C32.5 10 34.7 12.4 34.7 16V23.8',
  'M42 10.2V17.8C42 21.6 44.2 24 47.5 24C50.9 24 53.3 21.4 53.3 17.6',
  'M53.3 10.2V23.8',
  'M60.7 3.4V23.8',
  'M70 10.3L61.2 17.6',
  'M64.9 14.8L70.6 23.8',
  'M77.4 10.2V23.8',
  'M77.4 16.6C77.4 12.8 79.8 10.1 83.6 10.3',
  'M90 10.2V23.8',
  'M90 4.1V4.2',
];
export const NAME_STROKE = 3.7;
export const NAME_DOT = 4.9;

export function AnukriName({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 93 27"
      fill="none"
      stroke="currentColor"
      strokeWidth={NAME_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('h-4', className)}
    >
      {NAME_LINES.map((d, i) => (
        <path key={d} d={d} strokeWidth={i === NAME_LINES.length - 1 ? NAME_DOT : undefined} />
      ))}
    </svg>
  );
}
