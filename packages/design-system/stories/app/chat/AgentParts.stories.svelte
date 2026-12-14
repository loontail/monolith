<script module lang="ts">
  // The parts of an agent's view in the Agents panel, each alone: its head (ViewHead: All agents, the
  // title, how it stands, its facts, Stop), Stop while it stops, a Stop that failed, who started it
  // (StartedBy, as a row and as a line), the task as a message (TaskText), and a command's output in
  // the terminal's colours with its links (TerminalText). Who started it is an agent of the dev
  // mocks' chat with a background agent and the agent it started.
  import { defineMeta } from '@storybook/svelte-vite';
  import { agentsView, type AgentNode } from '$lib/agents/model';
  import StartedBy from '$lib/components/agents/StartedBy.svelte';
  import StopButton from '$lib/components/agents/StopButton.svelte';
  import StopFailed from '$lib/components/agents/StopFailed.svelte';
  import TaskText from '$lib/components/agents/TaskText.svelte';
  import TerminalText from '$lib/components/agents/TerminalText.svelte';
  import ViewHead from '$lib/components/agents/ViewHead.svelte';
  import type { AnsiRun } from '$lib/workspace/ansi';
  import { shownChat } from './chats';

  const { Story } = defineMeta({ title: 'App/Chat/AgentParts', component: ViewHead });

  const run = (text: string, over: Partial<AnsiRun> = {}): AnsiRun => ({
    text,
    fg: null,
    bg: null,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    ...over,
  });

  const OUTPUT: AnsiRun[][] = [
    [run('  VITE v7.1.4', { fg: 2, bold: true }), run('  ready in '), run('412 ms', { bold: true })],
    [],
    [
      run('  ➜  '),
      run('Local:', { bold: true }),
      run('   http://localhost:'),
      run('5173', { bold: true }),
      run('/'),
    ],
    [run('  ➜  Network: use --host to expose', { dim: true })],
    [run('  12:04:31 [vite] ', { dim: true }), run('hmr update ', { fg: 2 }), run('/src/lib/Header.svelte')],
    [
      run('  12:04:40 [vite] ', { dim: true }),
      run('error ', { fg: 1, bold: true }),
      run('Failed to parse src/app.css'),
    ],
  ];

  const TASK =
    'Trace how a session starts, from the click on Send to the first event: name every file it passes through and say where the time goes.';

  /** An agent another agent started, from the mocks' chat with both. */
  const started = async () => {
    const { session } = await shownChat('m1', ({ session }) =>
      agentsView(session).working.some((root) => root.children.length > 0),
    );
    const view = agentsView(session);
    const child = view.working.flatMap((root) => root.children)[0] ?? null;
    return { child };
  };
  const noop = () => undefined;
</script>

<Story name="Head" asChild>
  <div class="grid max-w-state gap-6">
    <ViewHead
      title="Trace how a session starts"
      standing="Working"
      facts="Explore · Sonnet 5.5 · 48.1k tokens · 0:48"
      onback={noop}
    >
      {#snippet action()}<StopButton
          label="Stop Trace how a session starts"
          stopping={false}
          onstop={noop}
        />{/snippet}
    </ViewHead>
    <ViewHead
      title="pnpm dev --port 5173"
      mono
      tip="Starts the dev server"
      standing="Running"
      facts="2:14"
      onback={noop}
    />
    <ViewHead
      title="A long title of an agent that runs on and on and has to give way before the facts and Stop beside it"
      standing="Done"
      facts="general-purpose · 112.4k tokens · 12:09"
      onback={noop}
    />
  </div>
</Story>

<Story name="Stop" asChild>
  <div class="flex gap-3">
    <StopButton label="Stop the agent" stopping={false} onstop={noop} />
    <span data-force="hover"><StopButton label="Stop the agent" stopping={false} onstop={noop} /></span>
    <span data-force="focus-visible">
      <StopButton label="Stop the agent" stopping={false} onstop={noop} />
    </span>
    <StopButton label="Stop the agent" stopping onstop={noop} />
  </div>
</Story>

<Story name="A Stop that failed" asChild>
  <div class="max-w-state">
    <StopFailed
      error={{ kind: 'refused', code: 'taskStopFailed', message: 'The task had already ended.' }}
      stopping={false}
    />
  </div>
</Story>

<Story name="Who started it" parameters={{ mocks: 'demo,act', setup: started }}>
  {#snippet template(_args, context)}
    {@const child = context.loaded.child as AgentNode | null}
    <div class="grid max-w-state gap-4">
      <StartedBy parent={child?.parent ?? null} as="row" onopen={noop} />
      <StartedBy parent={child?.parent ?? null} as="line" onopen={noop} />
      <StartedBy parent={child?.parent ?? null} as="line" indent={false} onopen={noop} />
    </div>
  {/snippet}
</Story>

<Story name="The task" asChild>
  <div class="grid max-w-state gap-4">
    <TaskText text={TASK} />
    <TaskText text={TASK}>
      {#snippet from()}Started by Plan the release{/snippet}
    </TaskText>
  </div>
</Story>

<Story name="A command's output" asChild>
  <pre class="max-w-chat font-mono text-code"><TerminalText lines={OUTPUT} /></pre>
</Story>
