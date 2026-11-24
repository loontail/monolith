// DEV ONLY. The app shell in the dev mocks: what About shows, and the empty world.

import { okData, type MockArea } from './registry';

export const app: MockArea = {
  flags: {
    empty: 'no accounts, no projects, no chats',
  },
  api: () => ({
    appInfo: async () =>
      okData({
        name: 'Monolith',
        version: '0.1.0',
        debug: true,
        dataRoot: 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\mock',
        storage: 'memory',
        warnings: [],
        build: {
          target: 'x86_64-pc-windows-msvc',
          profile: 'debug',
          tauriVersion: '2.12.5',
          webviewVersion: null,
        },
      }),
  }),
};
