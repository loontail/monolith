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
// The app's stores live for the page. Even with the same flags, one story may have opened a dialog
// or changed the selected account. Only redraws of that story can share its mock window.

import type { Loader, StoryContext } from '@storybook/svelte-vite';

let installed: { id: string | null; flags: string; autoStart: boolean; ready: Promise<void> } | null = null;

async function install(flags: string, autoStart: boolean) {
  const { installDevMocks } = await import('$lib/dev/mocks');
  await installDevMocks(flags);
  if (autoStart) {
    const { start } = await import('$lib/components/shell/start');
    await start();
  }
}

/** What a story's `setup` is. */
export type MockSetup = (context: StoryContext) => Record<string, unknown> | Promise<Record<string, unknown>>;

export const mockLoader: Loader = async (context) => {
  const { id, parameters } = context;
  const flags: unknown = parameters.mocks;
  if (typeof flags !== 'string') {
    // Leave the reload to the next story that needs a window, even if we return to the same one.
    if (installed) installed.id = null;
    return {};
  }
  const autoStart = parameters.start !== false;
  if (!installed) {
    installed = { id, flags, autoStart, ready: install(flags, autoStart) };
  } else if (installed.id !== id || installed.flags !== flags || installed.autoStart !== autoStart) {
    window.location.reload();
    // The page goes: this story never renders here.
    return new Promise<never>(() => {});
  }
  await installed.ready;
  const setup = parameters.setup as MockSetup | undefined;
  return setup ? await setup(context as StoryContext) : {};
};
