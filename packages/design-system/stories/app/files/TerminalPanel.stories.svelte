<script module lang="ts">
  // The terminal panel under the centre (the app's TerminalPanel), over the dev mocks of the approved
  // picture with a pretend shell (`terminal`; zsh on macOS): its head with a tab per shell
  // (TerminalTab) and each shell's view (ShellView); several shells, one under the pointer; a shell
  // that does not start yet, one that may not start, no shell installed, a folder that is gone; a
  // narrow panel, and macOS.
  import { defineMeta } from '@storybook/svelte-vite';
  import TerminalPanel from '$lib/components/terminal/TerminalPanel.svelte';
  import { click, hover, nth, pause } from './play';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/TerminalPanel',
    component: TerminalPanel,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref,terminal',
      covers: ['$lib/components/terminal/ShellView.svelte', '$lib/components/terminal/TerminalTab.svelte'],
    },
    play: () => pause(900),
  });

  /** `n` more shells from +, the pointer then over the `over`th tab. */
  const more = (n: number, over: number) => async () => {
    await pause(900);
    for (let i = 0; i < n; i++) {
      await click('[data-terminal-new]');
      await pause(400);
    }
    await hover(await nth('[data-terminal-tab]', over));
    await pause(700);
  };
</script>

<!-- As tall as the panel stands under the centre. -->
{#snippet template(args: { width?: number })}
  <div class="flex h-screen flex-col justify-end surface-window p-2">
    <div
      class="relative flex min-h-0 flex-col overflow-hidden surface-sheet"
      style:height="300px"
      style:width={args.width ? `${args.width}px` : undefined}
      data-island
    >
      <TerminalPanel visible />
    </div>
  </div>
{/snippet}

<Story name="A shell" />

<Story name="Several shells" play={more(3, 2)} />

<Story name="Starting" parameters={{ mocks: 'ref,terminal,terminal-slow' }} />

<Story name="May not start" parameters={{ mocks: 'ref,terminal,terminal-refused' }} />

<Story name="No shell installed" parameters={{ mocks: 'ref,terminal,terminal-none' }} />

<Story name="The folder is gone" parameters={{ mocks: 'ref,terminal,terminal-gone' }} />

<Story name="Narrow" args={{ width: 480 }} play={more(5, 1)} />

<Story name="macOS" globals={{ os: 'macos' }} parameters={{ mocks: 'ref,terminal,os-mac' }} />
