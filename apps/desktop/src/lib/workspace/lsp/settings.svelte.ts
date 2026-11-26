// Which languages the editor has a server for (Settings, Editor and terminal): the manager's view of
// each (lib/lsp/store.svelte.ts), as the editor's client asks for it. A language is on when its
// server is there and its switch is.

import { lsp } from '$lib/stores';

export const languageSettings = {
  /** The languages are known. */
  load: (): Promise<void> => lsp.ensure(),

  /** The server of `language` may run. */
  enabled: (language: string): boolean => lsp.language(language)?.on === true,

  /**
   * Hears which languages were switched, or got another server under their switch: all of one
   * change in one call, so languages that share a server restart it once.
   */
  listen: (listener: (languages: string[]) => void): (() => void) =>
    lsp.listen((before, now) => {
      const changed = now.languages
        .filter((l) => {
          const was = before?.languages.find((b) => b.id === l.id);
          return was?.on !== l.on || (l.on && was.version !== l.version);
        })
        .map((l) => l.id);
      if (changed.length > 0) listener(changed);
    }),
};
