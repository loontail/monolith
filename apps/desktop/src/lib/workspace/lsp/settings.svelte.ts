// Which languages the editor has a server for (Settings, Editor and terminal): the manager's view of
// each (lib/lsp/store.svelte.ts), as the editor's client asks for it. A language is on when its
// server is there and its switch is.

import { lsp } from '$lib/stores';

export const languageSettings = {
  /** The languages are known. */
  load: (): Promise<void> => lsp.ensure(),

  /** The server of `language` may run. */
  enabled: (language: string): boolean => lsp.language(language)?.on === true,

  /** Hears which language was switched, or got another server under its switch. */
  listen: (listener: (language: string) => void): (() => void) =>
    lsp.listen((before, now) => {
      for (const l of now.languages) {
        const was = before?.languages.find((b) => b.id === l.id);
        if (was?.on !== l.on || (l.on && was.version !== l.version)) listener(l.id);
      }
    }),
};
