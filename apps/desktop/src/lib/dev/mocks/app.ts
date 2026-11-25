// DEV ONLY. The app shell in the dev mocks: what About shows, the problems of the app, and the
// empty world.

import type { WarningCode } from '$lib/ipc/client';
import { okData, type MockArea } from './registry';

export const app: MockArea = {
  flags: {
    empty: 'no accounts, no projects, no chats',
    problems:
      'the core warns of everything it can: the strip over the content, the Problems of Settings › About',
  },
  api: (world) => ({
    appInfo: async () =>
      okData({
        name: 'Monolith',
        version: '0.1.0',
        // The picture's window is the one people have.
        debug: !world.flags.has('ref'),
        dataRoot: 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\mock',
        storage: world.flags.has('settings-memory') ? 'memory' : 'database',
        warnings: world.flags.has('problems')
          ? ['settingsNotSaved', 'foldersNotProtected', 'loggingDegraded'].map((code) => ({
              code: code as WarningCode,
              detail: null,
            }))
          : world.flags.has('about-problems')
            ? [{ code: 'foldersNotProtected', detail: null }]
            : [],
        build: {
          target: 'x86_64-pc-windows-msvc',
          profile: 'debug',
          tauriVersion: '2.12.5',
          webviewVersion: null,
        },
        updateFeed: ['feed', 'update', 'offline'].some((flag) => world.flags.has(`about-${flag}`)),
        licenses: true,
      }),
  }),
};
