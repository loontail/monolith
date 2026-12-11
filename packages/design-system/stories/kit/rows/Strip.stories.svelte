<script module lang="ts">
  // Strip: a line of fact under a header, over its content, with what can be done about it. Each
  // tone, with buttons, a cross that closes it, both, nothing; a band of the window's problems
  // (`band`, a line only between two); its roles; and where it is narrow, the buttons on a line of
  // their own so the words keep theirs.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { CircleAlert, GitMerge, Info, ShieldAlert, TriangleAlert, WifiOff } from '../../../src/icons';
  import Strip from '../../../src/Strip.svelte';
  import type { StripProps, Tone } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const satisfies readonly Tone[];
  const keep = () => undefined;

  /** The story's own args: the props, the words as text, and whether buttons end it. */
  type Args = Omit<StripProps, 'children' | 'actions'> & { text: string; buttons: boolean; closes: boolean };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/Strip',
    component: Strip,
    render: template,
    args: {
      icon: GitMerge,
      tone: 'attention',
      text: 'A merge is in progress: 3 files have conflicts.',
      buttons: true,
      closes: true,
    },
    argTypes: {
      tone: { control: 'select', options: TONES },
      role: { control: 'inline-radio', options: ['status', 'alert', 'alertdialog'] },
      text: { control: 'text', description: 'The words (the `children` snippet).' },
      buttons: { control: 'boolean', description: 'Buttons at its end (the `actions` snippet).' },
      closes: { control: 'boolean', description: 'A cross that closes it (`onclose`).' },
      icon: { control: false },
      onclose: { control: false },
    },
  });
</script>

{#snippet template({ text, buttons, closes, ...args }: Args)}
  <div class="w-[560px] overflow-hidden rounded-md border border-line">
    <Strip {...args} actions={buttons ? merge : undefined} onclose={closes ? keep : undefined}>{text}</Strip>
    <div class="h-16 surface-card"></div>
  </div>
{/snippet}

{#snippet merge()}
  <Button size="sm" variant="ghost">Abort</Button>
  <Button size="sm">Resolve</Button>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Each tone, its icon in it, the words in the text's colour. -->
<Story name="Tones" asChild>
  <div class="grid w-[560px] overflow-hidden rounded-md border border-line">
    {#each TONES as tone (tone)}
      <Strip icon={tone === 'error' ? CircleAlert : tone === 'attention' ? TriangleAlert : Info} {tone}>
        A strip in {tone}.
      </Strip>
    {/each}
  </div>
</Story>

<!-- What ends it: buttons, a cross, both, nothing; two lines of words. -->
<Story name="Ends" asChild>
  <Rows>
    <Row name="buttons">
      <div class="w-[560px] overflow-hidden rounded-md border border-line">
        <Strip icon={GitMerge} tone="attention" actions={merge}>A merge is in progress.</Strip>
      </div>
    </Row>
    <Row name="cross">
      <div class="w-[560px] overflow-hidden rounded-md border border-line">
        <Strip icon={Info} tone="info" onclose={keep} closeLabel="Close the tip">
          The tabs are kept per project.
        </Strip>
      </div>
    </Row>
    <Row name="both">
      <div class="w-[560px] overflow-hidden rounded-md border border-line">
        <Strip icon={ShieldAlert} tone="attention" role="alertdialog" actions={merge} onclose={keep}>
          This folder is not trusted yet.
        </Strip>
      </div>
    </Row>
    <Row name="two parts">
      <div class="w-[560px] overflow-hidden rounded-md border border-line">
        <Strip icon={WifiOff} tone="error" role="alert">
          <span class="font-medium">Offline.</span>
          <span class="text-muted">Changes are kept and sent once the network is back.</span>
        </Strip>
      </div>
    </Row>
  </Rows>
</Story>

<!-- Bands of the window's problems, over the row of islands: a line only between two. -->
<Story name="Bands" parameters={{ frame: 'frame' }} asChild>
  <div class="w-[640px] overflow-hidden rounded-md">
    <Strip band icon={WifiOff} tone="error" role="alert" onclose={keep}>The network is gone.</Strip>
    <Strip band icon={TriangleAlert} tone="attention" actions={merge} onclose={keep}>
      Two windows write to the same data folder.
    </Strip>
  </div>
</Story>

<!-- Narrow: the buttons go to a line of their own; long words wrap anywhere. -->
<Story name="Narrow" asChild>
  <Rows>
    <Row name="360 px">
      <div class="w-[360px] overflow-hidden rounded-md border border-line">
        <Strip icon={GitMerge} tone="attention" actions={merge} onclose={keep}>
          A merge is in progress: 3 files have conflicts.
        </Strip>
      </div>
    </Row>
    <Row name="long words">
      <div class="w-[360px] overflow-hidden rounded-md border border-line">
        <Strip icon={CircleAlert} tone="error" role="alert">
          C:\Users\&lt;user&gt;\code\projects\atlas\crates\runtime\src\session.rs could not be read.
        </Strip>
      </div>
    </Row>
  </Rows>
</Story>
