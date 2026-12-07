// DEV ONLY. The app shell in the dev mocks: what About shows, the problems of the app, and the
// empty world.

import type { WarningCode } from '$lib/ipc/client';
import { okData, type MockArea } from './registry';
import { checksUpdates } from './updates';

export const app: MockArea = {
  flags: {
    empty: 'no accounts, no projects, no chats',
    problems:
      'the core warns of everything it can: the strip over the content, the Problems of Settings › About',
    'core-down': 'the core does not answer the first time',
    'storage-failed': 'the database could not be opened',
    'os-mac': 'the core was built for macOS (Show in Finder)',
    'os-linux': 'the core was built for Linux (Show in file manager)',
  },
  api: (world) => ({
    appInfo: async () =>
      okData({
        name: 'Monolith',
        version: '0.1.0',
        // The picture's window is the one people have.
        debug: !world.flags.has('ref'),
        dataRoot: 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\mock',
        // As every path of the mocks, the world's OS has it (osPaths.ts).
        home: 'C:\\Users\\<user>',
        storage:
          world.flags.has('settings-memory') || world.flags.has('storage-failed') ? 'memory' : 'database',
        warnings: world.flags.has('problems')
          ? ['settingsNotSaved', 'foldersNotProtected', 'loggingDegraded'].map((code) => ({
              code: code as WarningCode,
              detail: null,
            }))
          : [
              ...(world.flags.has('storage-failed')
                ? [{ code: 'storageFailed' as const, detail: null }]
                : []),
              ...(world.flags.has('about-problems')
                ? [{ code: 'foldersNotProtected' as const, detail: null }]
                : []),
            ],
        build: {
          target:
            world.os === 'macos'
              ? 'aarch64-apple-darwin'
              : world.os === 'linux'
                ? 'x86_64-unknown-linux-gnu'
                : 'x86_64-pc-windows-msvc',
          profile: 'debug',
          tauriVersion: '2.12.5',
          webviewVersion: null,
        },
        updateFeed: checksUpdates(world),
        licenses: true,
      }),
  }),
};
