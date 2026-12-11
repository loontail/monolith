// The app's components over the app's dev mocks (apps/desktop/src/lib/dev/mocks), as the window
// has them with `?devMocks=<flags>`: a story names the flags, and the window's start runs on them.
//
//   parameters: { mocks: 'ref' }                    the mocks of the approved picture, then the start
//   parameters: { mocks: 'ref,slow', start: false }  the mocks alone, no start
//   parameters: { mocks: 'ref', setup: async () => ({ tab: layout.active }) }
//     then what the story needs, once the mocks and the start are in: what `setup` returns is the
//     story's `loaded` (its template's second argument: `context.loaded.tab`). Storybook runs the
//     loaders side by side, so a story's own loader would not wait for the mocks: use `setup`.
//
// The stores are the app's one set, kept for the page: the first story with mocks puts them in, and
// a story that asks for other flags loads the page again to start afresh.

import type { Loader, StoryContext } from '@storybook/svelte-vite';

/** The flags the page's mocks run on, once a story put them in. */
let installed: string | null = null;

/** What a story's `setup` is. */
export type MockSetup = (context: StoryContext) => Record<string, unknown> | Promise<Record<string, unknown>>;

export const mockLoader: Loader = async (context) => {
  const { parameters } = context;
  const flags: unknown = parameters.mocks;
  if (typeof flags !== 'string') return {};
  if (installed !== null && installed !== flags) {
    window.location.reload();
    // The page goes: this story never renders here.
    await new Promise(() => {});
  }
  if (installed === null) {
    installed = flags;
    const { installDevMocks } = await import('$lib/dev/mocks');
    await installDevMocks(flags);
    if (parameters.start !== false) {
      const { start } = await import('$lib/components/shell/start');
      await start();
    }
  }
  const setup = parameters.setup as MockSetup | undefined;
  return setup ? await setup(context as StoryContext) : {};
};
