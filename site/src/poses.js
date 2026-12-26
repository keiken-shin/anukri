import { POSES } from '../../src/components/welcome/cat.ts';
/* The walking cat is the logo cat on short legs, and its tail lies behind it. It sits at Ask, and lies down at Listen and Stays in. */
const H0 = POSES.logo.line;
export const LEGS = [
  [
    23.6,
    20.7,
    23.6,
    25.2
  ],
  [23.6, 20.7, 23.6, 25.2],
  [6.6, 20.3, 6.4, 25.2],
  [6.6, 20.3, 6.4, 25.2]
];
POSES.trail = {
  line: [
    'M-9 25.15C-3 25.15 -5 18 -1.4 17.4C.6 17.1 2.4 18.6 4 17.6',
    'M4 17.6C5 12.4 9 9.6 14 9.6C16 9.6 17.6 9.9 19 10.6',
    H0[2],
    H0[3],
    'M24.8 20.7H6.4'
  ],
  legs: LEGS,
  legSize: 1
};
POSES.sitting = {
  line: [
    'M-9 25.15H1C4.6 25.15 5.4 23.4 5.6 20.4',
    ...POSES.sit.line.slice(1, 4),
    'M21 15.2C20 17.6 20.6 21.6 21.2 25.15'
  ],
  legs: [
    [
      21.2,
      25.15,
      21.2,
      25.15
    ],
    [21.2, 25.15, 21.2, 25.15],
    [6, 21.4, 13.6, 25.15],
    [6, 21.4, 13.6, 25.15]
  ],
  legSize: 1
};
POSES.lying = {
  line: [
    'M-9 25.15H-1C1.4 25.15 3 25 3.6 24.05',
    'M3.6 24.05C4 17.45 8.6 14.05 14 14.05C16 14.05 17.6 14.35 19 15.05',
    'M19 15.05L19.9 10.75L23.2 13.65H25.2L28.4 10.75L28.7 16.45',
    'M28.7 16.45C29.7 20.45 28.9 25.15 24.8 25.15',
    'M24.8 25.15H10.4'
  ],
  legs: LEGS.map(() => [16, 25.15, 16, 25.15]),
  legSize: 1
};
