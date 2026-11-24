// DEV ONLY. Background work in the dev mocks (docs/design/activity.md): a subagent launched
// in the background (`toolCallFinished.background`) that runs on after its turn ended, then
// ends with its task (`taskEnded`) and the CLI's task-notification turn (W2-13, CU-05).
// W2-10 and W3-01a add their task events and the Activity tab here. Paths use placeholders.

import type { MockArea } from './registry';
import { p, Script } from './script';

const TYPE = 'Explore';
const DESCRIPTION = 'Map the session runtime';
const TASK_ID = 'a5c2e8f41b09d7a36';
/** The Agent call of the seeded script (`Script` ids: `<script>-t<n>`, the call first). */
const CALL = 'm1-bg-t1';

export const activity: MockArea = {
  flags: {
    'bg-agent':
      'm1 ends with an agent running in the background; its task ends about 6 s after the chat opens',
  },
  seed: (world) => {
    if (!world.flags.has('bg-agent')) return;
    const s = new Script('m1-bg');
    s.user('Map the session runtime in the background while I look at the PR.');
    s.status('working', 30);
    s.subagent(
      TYPE,
      DESCRIPTION,
      (parent) => {
        s.tool(
          'Glob',
          'search',
          { pattern: 'crates/**/structured/*.rs' },
          'crates\\dardanus-adapter-claude\\src\\structured\\mod.rs\ncrates\\dardanus-adapter-claude\\src\\structured\\lifecycle.rs',
          { parent },
        );
      },
      null,
      { prompt: 'List the files of the session runtime and what each one does' },
    );
    s.add(
      'toolCallFinished',
      {
        toolUseId: CALL,
        result: { text: 'Async agent launched successfully.', truncated: false, bytes: 34 },
        background: { status: 'async_launched', taskId: TASK_ID },
      },
      240,
    );
    s.text(
      'An Explore agent maps the session runtime in the background. I will sum it up when it reports back.',
    );
    s.turn(4_800, 620, 180, 41_000, 0.02);
    s.status('idle');
    world.session(world.chat('m1')).record(s);
  },
  afterAttach: (world, s) => {
    if (!world.flags.has('bg-agent') || s.chat.id !== 'm1' || s.handlers.length !== 1) return;
    // The agent works on with no message from the user, then its task ends.
    const end = new Script('m1-bg-end');
    end.add(
      'toolCallStarted',
      {
        toolUseId: 'm1-bg-end-t1',
        name: 'Read',
        kind: 'read',
        input: { file_path: p('crates/dardanus-adapter-claude/src/structured/lifecycle.rs') },
        parentToolUseId: CALL,
      },
      2_400,
    );
    end.add(
      'toolCallFinished',
      {
        toolUseId: 'm1-bg-end-t1',
        result: { text: '//! The lifecycle of a chat process.', truncated: false, bytes: 37 },
        durationMs: 300,
      },
      300,
    );
    end.add(
      'taskEnded',
      {
        taskId: TASK_ID,
        toolUseId: CALL,
        status: 'completed',
        summary: `Agent "${DESCRIPTION}" completed`,
      },
      3_200,
    );
    end.add(
      'userMessage',
      { text: '<task-notification>…</task-notification>', origin: 'task-notification' },
      40,
    );
    end.status('working', 20);
    end.text(
      'The agent finished: the session runtime lives in `structured/` (the process and its lifecycle) and `stream/` (the protocol mapping).',
      { stream: true },
    );
    end.turn(2_900, 540, 120, 42_000, 0.01);
    end.status('idle');
    s.play(end);
  },
};
