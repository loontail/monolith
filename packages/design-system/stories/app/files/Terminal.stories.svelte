<script module lang="ts">
  // A sign-in console (the app's Terminal): xterm.js bound to a terminal source, as the sign-in
  // dialog shows it. The source here is the story's own: it hands the view a recorded screen and
  // takes nothing back; links in it open through the confirm step.
  import { defineMeta } from '@storybook/svelte-vite';
  import Terminal from '$lib/components/Terminal.svelte';
  import type { TerminalSource } from '$lib/runtime/ports';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/Terminal',
    component: Terminal,
    parameters: { mocks: 'ref', start: false },
  });

  const ESC = '\u001b';
  const SIGN_IN = [
    `${ESC}[1mSign in${ESC}[0m`,
    '',
    'Opening the browser to sign in. If it does not open, visit:',
    `${ESC}[36mhttps://example.com/oauth/authorize?code=true&client_id=placeholder${ESC}[0m`,
    '',
    'Paste the code here if asked: ',
  ].join('\r\n');
  const LONG = Array.from(
    { length: 60 },
    (_, i) => `line ${String(i + 1).padStart(2, '0')}: ${'output '.repeat(14)}`,
  ).join('\r\n');

  /** A source that shows `screen` once and takes the user's typing nowhere. */
  function recorded(screen: string): TerminalSource {
    return {
      id: 'story',
      write: () => undefined,
      resize: () => undefined,
      attach(onOutput) {
        const bytes = new TextEncoder().encode(screen);
        queueMicrotask(() => onOutput(bytes.buffer as ArrayBuffer, false));
        return () => undefined;
      },
      close: () => undefined,
    };
  }
</script>

<Story name="A sign-in" args={{ source: recorded(SIGN_IN), label: 'Sign-in console' }}>
  {#snippet template(args)}
    <div class="h-[320px] w-[720px]"><Terminal {...args} class="h-full" /></div>
  {/snippet}
</Story>

<Story name="More than it shows" args={{ source: recorded(LONG), label: 'Sign-in console' }}>
  {#snippet template(args)}
    <div class="h-[320px] w-[720px]"><Terminal {...args} class="h-full" /></div>
  {/snippet}
</Story>

<Story name="Narrow" args={{ source: recorded(SIGN_IN), label: 'Sign-in console' }}>
  {#snippet template(args)}
    <div class="h-[320px] w-[360px]"><Terminal {...args} class="h-full" /></div>
  {/snippet}
</Story>
