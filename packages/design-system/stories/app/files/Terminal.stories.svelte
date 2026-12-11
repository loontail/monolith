<script module lang="ts">
  // A sign-in console (the app's Terminal): xterm.js bound to a sign-in's terminal, as the dialog of
  // the sign-in shows it, here with the sample screen the dev mocks' sign-in prints. Its colours are
  // the terminal's own; with more than it shows, it scrolls; narrow, it wraps.
  import { defineMeta } from '@storybook/svelte-vite';
  import Terminal from '$lib/components/Terminal.svelte';
  import { encode, loginScreen } from '$lib/dev/sampleAnsi';
  import { BufferedTerminal } from '$lib/runtime/terminal';

  /** More lines than the console shows. */
  const LONG = Array.from(
    { length: 60 },
    (_, i) => `line ${String(i + 1).padStart(2, '0')}: ${'output '.repeat(14)}`,
  ).join('\r\n');

  /** A terminal that prints `screen` (the sample sign-in's by default) and takes nothing back. */
  function sample(screen?: string): BufferedTerminal {
    const terminal = new BufferedTerminal({ write: () => {}, resize: () => {}, close: () => {} }, 'sample');
    terminal.push(encode(screen ?? loginScreen()));
    return terminal;
  }

  const { Story } = defineMeta({
    title: 'App/Files & viewers/Terminal',
    component: Terminal,
    render: template,
    parameters: { mocks: 'ref', start: false },
  });
</script>

{#snippet template(args: { width?: number; long?: boolean })}
  <div style:height="360px" style:width={`${args.width ?? 720}px`} class="flex flex-col">
    <Terminal source={sample(args.long ? LONG : undefined)} label="Sign-in console" class="min-h-0 flex-1" />
  </div>
{/snippet}

<Story name="A sign-in" />

<Story name="More than it shows" args={{ long: true }} />

<Story name="Narrow" args={{ width: 360 }} />
