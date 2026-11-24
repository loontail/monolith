// DEV ONLY. The sidebar's states at a glance (W2-07b), for scripts/ui-snapshot.mjs: a row in
// every state (working, needs you, failed, interrupted by an app exit, a result not yet seen
// with `unseen:m3`, idle) and project counts of each kind. The statuses are set after the
// other areas recorded their histories (this area is listed last). Nothing here is real
// data.

import type { MockArea } from './registry';
import type { MockChat } from './sidebar';

const EXTRA: readonly MockChat[] = [
  {
    id: 'm7',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Port the quit dialog to the runtime',
    status: { state: 'exited' },
    minutesAgo: 70,
    interrupted: true,
  },
  {
    id: 'm8',
    projectId: 'mockp2',
    profileId: 'mockhome',
    title: 'Tune the launcher’s cold start',
    status: { state: 'working' },
    minutesAgo: 1,
  },
];

export const states: MockArea = {
  flags: {
    'sidebar-states':
      'chats in every sidebar state; dardanus waits for the user, loontail-launcher works and failed',
  },
  init: (world) => {
    if (!world.flags.has('sidebar-states') || world.flags.has('empty')) return;
    world.chats = [...world.chats, ...EXTRA.map((c) => ({ ...c, status: { ...c.status } }))];
  },
  seed: (world) => {
    if (!world.flags.has('sidebar-states')) return;
    const set = (id: string, patch: Partial<MockChat>) => {
      const chat = world.chats.find((c) => c.id === id);
      if (chat) Object.assign(chat, patch);
    };
    set('m1', { status: { state: 'working' } });
    set('m2', { status: { state: 'blocked', kind: 'permission' } });
    set('m3', { status: { state: 'exited' } });
    set('m4', { status: { state: 'exited' } });
    set('m5', { status: { state: 'failed' }, projectId: 'mockp2' });
  },
};
