/** What the start page can show, beside the greeting and the box. Each is a switch of its own. */
export const START_PARTS = [
  { key: 'start_cat', label: 'The cat' },
  { key: 'start_ideas', label: 'Ways to begin' },
  { key: 'start_chats', label: 'Recent chats' },
  { key: 'start_drafts', label: 'Recent drafts' },
  { key: 'start_workspaces', label: 'Workspaces' },
] as const;

/** `{}` is where the name goes, with a comma. All of them read well without one. */
const ANY = [
  'What is on your mind{}?',
  'Good to see you{}.',
  'Where were we{}?',
  'Take your time{}.',
  'What are we making today{}?',
  'Pull up a chair{}.',
];
const BY_HOUR: [until: number, lines: string[]][] = [
  [5, ['Still up{}?', 'Quiet hours{}. Good for thinking.']],
  [12, ['Good morning{}.', 'Morning{}. Tea first?']],
  [17, ['Good afternoon{}.', 'How is the day going{}?']],
  [22, ['Good evening{}.', 'One more thing before the day ends{}?']],
  [24, ['Still up{}?', 'Quiet hours{}. Good for thinking.']],
];

const ofHour = (hour: number) => BY_HOUR.find(([until]) => hour < until)![1];

/** The plain greeting of the hour, for the first meeting. */
export const greetingOf = (hour: number): string => ofHour(hour)[0];

let last = '';

/** A greeting that fits the hour, and is not the one shown before. */
export function nextGreeting(hour: number, random = Math.random): string {
  const lines = [...ofHour(hour), ...ANY].filter((l) => l !== last);
  last = lines[Math.floor(random() * lines.length)];
  return last;
}

export function greet(line: string, name: string): string {
  return line.replace('{}', () => (name.trim() ? `, ${name.trim()}` : ''));
}
