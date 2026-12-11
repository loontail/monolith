<script module lang="ts">
  // NoticeCard: the outcome of something that has no place of its own ("Archived …", with Undo), a
  // toast over the page. Its tones (an error has a stronger border and is an alert), with and
  // without an action, running, on the frame (`ground`, the side bar's foot), long words cut at four
  // lines, a narrow card.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Ban, Check, CircleCheck, Clock, Download, Info, TriangleAlert } from '../../../src/icons';
  import NoticeCard from '../../../src/NoticeCard.svelte';
  import type { NoticeCardProps, Tone } from '../../../src/types';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const satisfies readonly Tone[];
  const ICONS = {
    fg: Check,
    muted: Clock,
    attention: TriangleAlert,
    ok: CircleCheck,
    error: Ban,
    info: Info,
  };
  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const MANY =
    'The branch could not be created because a branch named task/usage-ring already exists in this repository, and another one with the same name was pushed to origin by someone else while you were away, so pick a new name or fetch and check it out instead of making a new one.';
  const nothing = () => undefined;

  type Args = Omit<NoticeCardProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/NoticeCard',
    component: NoticeCard,
    render: template,
    args: {
      label: 'Archived “Fix flaky migration”',
      icon: Check,
      tone: 'fg',
      action: { label: 'Undo', onclick: nothing },
      onclose: nothing,
      ground: false,
    },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      tone: { control: 'select', options: TONES },
      icon: { control: false },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <div class="w-[256px]"><NoticeCard {...args}>{label}</NoticeCard></div>
{/snippet}

<Story name="Playground" />

<Story
  name="Error"
  args={{
    icon: Ban,
    tone: 'error',
    action: undefined,
    label: 'The branch could not be created: there is already a branch with this name',
  }}
/>

<Story name="Action running" args={{ action: { label: 'Undo', busy: true, onclick: nothing } }} />

<Story name="Tones" asChild>
  <div class="grid w-[256px] gap-1.5">
    {#each TONES as tone (tone)}
      <NoticeCard icon={ICONS[tone]} {tone} onclose={nothing}>A toast in the tone “{tone}”</NoticeCard>
    {/each}
  </div>
</Story>

<!-- On the frame, at the side bar's foot: a piece of the sheet in its tone. -->
<Story name="On the frame" parameters={{ frame: 'frame' }} asChild>
  <div class="grid w-[256px] gap-1.5">
    <NoticeCard icon={Download} ground onclose={nothing}>Saved 3 files to Downloads</NoticeCard>
    <NoticeCard icon={Ban} tone="error" ground onclose={nothing}>
      The branch could not be created: there is already a branch with this name
    </NoticeCard>
    <NoticeCard icon={Check} ground action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>
      Archived “Fix flaky migration”
    </NoticeCard>
  </div>
</Story>

<!-- A path without a place to break; words past four lines cut there (the whole in the tooltip); the
     action under the words where they need the room. -->
<Story name="Long words and narrow" asChild>
  <div class="grid gap-4">
    <div class="w-[256px]">
      <NoticeCard icon={Ban} tone="error" action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>
        {LONG}
      </NoticeCard>
    </div>
    <div class="w-[256px]">
      <NoticeCard icon={Ban} tone="error" onclose={nothing}>{MANY}</NoticeCard>
    </div>
    <div class="w-[200px]">
      <NoticeCard icon={Check} action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>
        Archived “Fix flaky migration”
      </NoticeCard>
    </div>
  </div>
</Story>

<Story name="Button states" asChild>
  <div class="grid w-[256px] gap-1.5">
    {#each [['hover', 'hover'], ['pressed', 'hover active'], ['focus', 'focus-visible']] as const as [name, force] (name)}
      <NoticeCard
        icon={Check}
        action={{ label: 'Undo', onclick: nothing }}
        onclose={nothing}
        data-force={force}
        data-force-on="button"
      >
        Buttons {name}
      </NoticeCard>
    {/each}
  </div>
</Story>
