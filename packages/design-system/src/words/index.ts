// What the kit says on its own: a small dictionary of its keys (`ui.*`, `mark.*`), English here. The
// app hands the kit its own translator when it starts (`useWords`), so these words follow its
// language and its macOS words like every other; until then, and in the stories, they are the
// English ones. `kitText.t` reads the translator at each call, so a template that calls it follows a
// translator that reads reactive state (the app's locale).

import { MARK_WORDS } from './mark';
import { UI_WORDS } from './ui';

export { MARK_WORDS } from './mark';
export { UI_WORDS } from './ui';

/** Every word of the kit, by its key. */
export const KIT_WORDS = { ...UI_WORDS, ...MARK_WORDS } as const;

/** A key of the kit's own words. */
export type KitKey = keyof typeof KIT_WORDS;
/** The values of a message's {placeholders}. */
export type Params = Readonly<Record<string, string | number>>;

/** Fills {name} placeholders; unknown placeholders stay as written. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

/** What the app hands the kit. */
export interface Translator {
  /** The message of a key, its placeholders filled. */
  t(key: KitKey, params?: Params): string;
  /** The language numbers are written in (`toLocaleString`). */
  locale(): string;
}

const ENGLISH: Translator = {
  t: (key, params) => format(KIT_WORDS[key], params),
  locale: () => 'en',
};

let current: Translator = ENGLISH;

/** The app's translator from now on; null: the English words again. */
export function useWords(translator: Translator | null): void {
  current = translator ?? ENGLISH;
}

/** The kit's words, through the translator in use. */
export const kitText = {
  t: (key: KitKey, params?: Params): string => current.t(key, params),
  get locale(): string {
    return current.locale();
  },
};
