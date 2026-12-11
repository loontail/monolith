<script module lang="ts">
  // QuestionStrip: a question of a page in a strip (a camera, a download that can run a program). It
  // takes no focus and answers nothing by itself. Its "yes" counts once it was on screen for
  // `settleMs` and is a single click of the user (`gate`); its "no" at once. A box to remember the
  // answer (`remember`), a hairline of progress (`progress`), its tones; narrow, its buttons go to a
  // line of their own; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { Download, Shield, Video } from '../../../src/icons';
  import QuestionStrip from '../../../src/QuestionStrip.svelte';
  import type { QuestionStripProps } from '../../../src/types';
  import Live from './parts/Live.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';

  type Args = Omit<QuestionStripProps, 'children' | 'actions' | 'icon'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/QuestionStrip',
    component: QuestionStrip,
    render: template,
    args: { tone: 'attention', settleMs: 500, remember: false },
    argTypes: {
      tone: { control: 'select', options: ['fg', 'muted', 'attention', 'ok', 'error', 'info'] },
      progress: { control: { type: 'range', min: 0, max: 1, step: 0.05 } },
      settleMs: { control: 'number' },
      remember: { control: 'boolean' },
    },
  });
</script>

{#snippet template(args: Args)}
  <div class="border border-line">
    <QuestionStrip {...args} icon={Video}>
      <span><span class="font-semibold">localhost:5173</span> wants to use your camera</span>
      {#snippet actions(gate)}
        <Button size="strip">Block</Button>
        <Button size="strip" variant="primary" disabled={!gate.armed}>Allow</Button>
      {/snippet}
    </QuestionStrip>
  </div>
{/snippet}

<Story name="Playground" />

<!-- Its "yes" waits long: the picture shows it held. -->
<Story name="Settling" args={{ settleMs: 60_000 }} />

<Story name="Nothing to remember" args={{ remember: undefined }} />

<!-- The kinds of question: a program that can run, a download on its way, each tone. -->
<Story name="Kinds" asChild>
  <Live value={{ remember: true }}>
    {#snippet children(s)}
      <div class="grid gap-3">
        <div class="border border-line">
          <QuestionStrip icon={Video} tone="attention" bind:remember={s.remember}>
            <span><span class="font-semibold">localhost:5173</span> wants to use your camera</span>
            {#snippet actions(gate)}
              <Button size="strip">Block</Button>
              <Button size="strip" variant="primary" disabled={!gate.armed}>Allow</Button>
            {/snippet}
          </QuestionStrip>
          <QuestionStrip icon={Shield} tone="attention">
            <span class="font-semibold">setup.exe</span><span class="text-muted">
              18 MB from example.org
            </span><span class="text-attention">It can run a program on this computer</span>
            {#snippet actions(gate)}
              <Button size="strip" variant="ghost" disabled={!gate.armed}>Save anyway</Button>
              <Button size="strip">Cancel</Button>
            {/snippet}
          </QuestionStrip>
          <QuestionStrip icon={Download} progress={0.4}>
            <span class="font-semibold">trace.zip</span><span class="text-muted">1.2 of 2.4 MB</span>
            {#snippet actions()}<Button size="strip" variant="ghost">Cancel</Button>{/snippet}
          </QuestionStrip>
        </div>
        {#each ['fg', 'muted', 'ok', 'error', 'info'] as const as tone (tone)}
          <div class="border border-line">
            <QuestionStrip icon={Shield} {tone}>
              <span>Tone {tone}</span>
              {#snippet actions()}<Button size="strip">Answer</Button>{/snippet}
            </QuestionStrip>
          </div>
        {/each}
      </div>
    {/snippet}
  </Live>
</Story>

<!-- Beside a chat a page is as narrow as this: the buttons go to a line of their own. -->
<Story name="Narrow" asChild>
  <div class="w-[360px] border border-line">
    <QuestionStrip icon={Video} tone="attention" remember={false}>
      <span><span class="font-semibold">localhost:5173</span> wants to use your camera</span>
      {#snippet actions(gate)}
        <Button size="strip">Block</Button>
        <Button size="strip" variant="primary" disabled={!gate.armed}>Allow</Button>
      {/snippet}
    </QuestionStrip>
    <QuestionStrip icon={Shield} tone="attention" progress={0.4}>
      <span class="font-semibold">setup.exe</span><span class="text-muted">18 MB from example.org</span>
      {#snippet actions(gate)}
        <Button size="strip" variant="ghost" disabled={!gate.armed}>Save anyway</Button>
        <Button size="strip">Cancel</Button>
      {/snippet}
    </QuestionStrip>
  </div>
</Story>

<Story name="Long words" asChild>
  <div class="w-[392px] border border-line">
    <QuestionStrip icon={Shield} tone="attention">
      <span class="font-semibold">{LONG}</span><span class="text-muted">18 MB from example.org</span>
      {#snippet actions()}<Button size="strip">Cancel</Button>{/snippet}
    </QuestionStrip>
  </div>
</Story>
