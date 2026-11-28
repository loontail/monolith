// DEV ONLY. What the CLI tells a chat besides the conversation: the CLI-version
// notice, a notification, a refused answer that a fallback model answered, an interrupted
// partial with its mark, and a queued message that Stop cancelled. Texts are the mocks'.

import type { MockArea } from './registry';
import { Script } from './script';

export const notices: MockArea = {
  flags: {
    notices:
      'm1 shows the CLI-version notice, a notification, a refusal fallback, an interrupted partial and a message Stop cancelled',
  },
  seed: (world) => {
    if (!world.flags.has('notices')) return;
    const s = new Script('m1-notices');
    s.status('idle', 0);
    s.user('Summarise what changed in the session runtime this week.');
    s.status('working');
    s.add('notification', {
      message: 'Claude Code updated to 2.1.400; Monolith was verified with 2.1.331',
      level: 'notice',
      source: 'monolith',
      code: 'cliVersionChanged',
    });
    s.add(
      'cliVersionChanged',
      // The account whose CLI changed (structured/init.rs).
      { profileId: 'mockwork', version: '2.1.400', previous: '2.1.331', verifiedVersion: '2.1.331' },
      0,
    );
    s.add('notification', {
      message: 'Background indexing finished',
      level: 'notice',
      source: 'notification',
      key: 'indexing',
    });
    s.add('modelRefusal', {
      fallback: true,
      originalModel: 'claude-opus-5-5',
      fallbackModel: 'claude-sonnet-5-5',
      scope: 'turn',
      message: 'claude-opus-5-5 declined this request; claude-sonnet-5-5 answers it instead.',
    });
    s.text(
      'Three changes landed: the stream mapper stores an unchanged init only once, output counts come from the API responses, and Stop now drops queued messages too.',
    );
    s.turn(6_200, 820, 240, 38_000, 0.02);
    s.status('idle');
    s.user('Now write the release note as a long story.');
    s.status('working');
    s.add(
      'agentText',
      {
        messageId: 'm1-notices-cut',
        blockIndex: 0,
        text: 'Once upon a time, the chat runtime kept every init it was sent, and',
        interrupted: true,
      },
      1_400,
      { itemId: 'm1-notices-cut:0' },
    );
    s.add('userPrompt', { text: 'And add the version notice.', attachments: [], queued: true }, 300, {
      itemId: 'm1-notices-queued',
    });
    s.add('messagesCancelled', { itemIds: ['m1-notices-queued'] }, 500);
    s.add('turnFailed', {
      subtype: 'error_during_execution',
      message: '',
      interrupted: true,
      terminalReason: 'aborted_streaming',
      queuedTurns: 0,
    });
    s.status('idle');
    world.session(world.chat('m1')).record(s);
  },
};
