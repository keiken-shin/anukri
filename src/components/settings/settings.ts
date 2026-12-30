/**
 * Every setting the app has, in the order it is shown. The Settings window
 * draws its rows from this list and its search reads the same one, so a
 * setting cannot be on screen and missing from the search.
 */

export const SECTIONS = {
  you: { group: 'You', title: 'About you', about: 'What Anukri calls you, and what it knows about you.' },
  appearance: { group: 'You', title: 'Appearance', about: 'How Anukri looks to you.' },
  start: { group: 'You', title: 'Start page', about: 'What you see when you open a new chat.' },
  chat: { group: 'You', title: 'Chat', about: 'What happens while you talk with Anukri.' },
  personas: { group: 'You', title: 'Personas', about: 'Who answers you, and in what voice.' },
  models: { group: 'Anukri', title: 'Models', about: 'The models Anukri thinks with, and how much they read at once.' },
  voice: { group: 'Anukri', title: 'Voice', about: 'Talk to Anukri, and let it listen to videos and recordings.' },
  privacy: { group: 'App', title: 'Privacy and data', about: 'Where your things are, and what leaves this computer.' },
  shortcuts: { group: 'App', title: 'Shortcuts', about: 'Keys that save you a click.' },
  about: { group: 'App', title: 'About Anukri', about: 'A quiet place to read, think and write, on your own computer.' },
} as const;

export type SectionId = keyof typeof SECTIONS;

interface Setting {
  section: SectionId;
  title: string;
  about?: string;
  /** Other words people look for. */
  words: string;
}

const list = <T extends Record<string, Setting>>(t: T) => t;

export const SETTINGS = list({
  theme: { section: 'appearance', title: 'Theme', about: 'Light paper, dark ink, or the same as your computer.', words: 'dark light night mode system black white look' },
  accent: { section: 'appearance', title: 'Accent', about: "The color of buttons, links and the place you are. Neel is Anukri's own.", words: 'color colour blue green gray neel peacock graphite button' },

  name: { section: 'you', title: 'Your name', about: 'Or a nickname. Anukri greets you with it.', words: 'nickname greeting hello call me user profile account personalization' },
  known: { section: 'you', title: 'Notes about you', about: 'What Anukri keeps in mind about you. You can change it or delete it.', words: 'personalization facts know profile account' },
  start: { section: 'start', title: 'What it shows', about: 'With the greeting and the box.', words: 'home welcome customize recent chats drafts workspaces ideas suggestions greeting begin cat minimal' },

  notes: {
    section: 'chat',
    title: 'Take notes as you chat',
    about: 'Anukri writes down what is worth keeping about you and your work, and adds to the graph. You can undo each note, or change it on the Notes page.',
    words: 'memory remember learn automatic graph forget',
  },
  graph: { section: 'chat', title: 'Graph beside the chat', about: 'A small live view of how the ideas in a chat connect.', words: 'panel knowledge ideas side' },

  persona: { section: 'personas', title: 'Default persona', about: 'Answers in new chats outside a workspace. A workspace can choose its own.', words: 'assistant role character' },
  personas: { section: 'personas', title: 'Your personas', words: 'new add edit delete picture instructions system prompt role character' },

  engine: { section: 'models', title: "Anukri's own engine", about: 'It runs a model on this computer, and you install nothing else. It works without the internet.', words: 'easy setup set up download get model llama.cpp built in remove uninstall' },
  server: { section: 'models', title: 'Model server', about: "The program that runs your models: Anukri's own engine, Ollama, LM Studio, llama.cpp, or another one that speaks the OpenAI format. On this computer, or a shared one.", words: 'ollama lm studio lmstudio llama.cpp jan vllm openai api address server host url connection connect port network local' },
  key: { section: 'models', title: 'Key', about: 'Only if your server asks for one. Windows keeps it safe, and Anukri sends it to this address only.', words: 'api key token password secret login auth bearer' },
  installed: { section: 'models', title: 'Installed models', about: 'New chats start with the default model. You can change it in any chat.', words: 'default llm qwen gemma llama size choose document search embedding embeddings' },
  context: {
    section: 'models',
    title: 'Context window',
    about: 'How much the model reads at once: your question, the passages from your documents, and the chat so far. More room helps with long documents, but needs more graphics memory and slows the first word.',
    words: 'tokens memory length room pages long num_ctx gpu vram',
  },
  helper: {
    section: 'models',
    title: 'Helper model',
    about: 'Does the small jobs: summaries, names for chats, notes and the graph. A small model is enough, and it keeps the chat model free.',
    words: 'extraction background small summary title',
  },

  pack: { section: 'voice', title: 'Voice pack', about: 'What Anukri listens with. It hears the words of a video, and does not look at the picture.', words: 'whisper speech download video audio recording transcribe nvidia' },
  language: { section: 'voice', title: 'The language you speak', about: 'For the microphone in a chat. Choose one if Anukri often mistakes it for another.', words: 'dictation dictate microphone mic talk speak hindi english' },
  microphone: { section: 'voice', title: 'Microphone', about: 'It is open only while you talk, and the sound is deleted when your words are written.', words: 'mic input dictation record headset device choose' },

  data: { section: 'privacy', title: 'Where your things are', about: 'Your chats, documents, notes and settings are in one folder on this computer.', words: 'folder storage database backup files location path export' },
  leaves: { section: 'privacy', title: 'What leaves this computer', words: 'internet network online web search cloud send private offline' },
  usage: { section: 'privacy', title: 'Usage data', about: 'Anukri sends no usage data and no crash reports to anyone.', words: 'telemetry analytics tracking statistics' },
  clear: {
    section: 'privacy',
    title: 'Delete your things',
    about: 'They are gone for good. If you may want them back, first make a copy of the folder above.',
    words: 'clear remove erase wipe all chats history media files pictures videos documents drafts notes memory graph space',
  },
  fresh: {
    section: 'privacy',
    title: 'Start like new',
    about: 'Deletes everything above, your workspaces, personas and settings. Your models, the voice pack and the files in your linked folders stay.',
    words: 'reset clear remove erase wipe delete all data everything factory first start over fresh clean',
  },

  keys: { section: 'shortcuts', title: 'Keyboard shortcuts', words: 'keys ctrl hotkey enter escape new chat search save dictate' },

  meaning: { section: 'about', title: 'What the name means', words: 'anukri sanskrit word dictionary hindi' },
  logo: { section: 'about', title: 'What the logo says', words: 'cat book eyes icon mark morse' },
  again: { section: 'about', title: 'The first start', about: 'The cat, the brush and the first questions, once more. Your chats and notes stay as they are.', words: 'welcome setup intro onboarding tour animation film replay play again' },
  license: { section: 'about', title: 'License', about: 'Anukri is open source, under the Apache License 2.0. The libraries inside it keep their own licenses.', words: 'apache open source legal copyright libraries third party credits' },
  version: { section: 'about', title: 'Version', about: 'Say this number when you report a problem.', words: 'number release build' },
  updates: { section: 'about', title: 'Look for new versions', about: 'Once a day, Anukri asks GitHub if there is a newer one. Nothing of yours is sent. You decide when to get it.', words: 'update upgrade download install newest latest automatic github' },
});

export type SettingId = keyof typeof SETTINGS;

const split = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean);

/**
 * The settings that fit what is typed: each word must begin a word of the
 * setting. A hit in the title comes first, then in the other words, then in
 * the description or the name of its part.
 */
export function findSettings(typed: string): SettingId[] {
  const wanted = split(typed);
  if (!wanted.length) return [];
  const scored = (Object.entries(SETTINGS) as [SettingId, Setting][]).map(([id, s]) => {
    const places = [s.title, s.words, `${s.about ?? ''} ${SECTIONS[s.section].title}`].map(split);
    const at = wanted.map((w) => places.findIndex((words) => words.some((x) => x.startsWith(w))));
    return { id, score: at.includes(-1) ? Infinity : at.reduce((a, b) => a + b, 0) };
  });
  // The sort keeps the order of the list for equal scores.
  return scored.filter((s) => s.score < Infinity).sort((a, b) => a.score - b.score).map((s) => s.id);
}
