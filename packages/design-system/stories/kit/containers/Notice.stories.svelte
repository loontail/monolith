<script module lang="ts">
  // Notice: one line of fact inside a column ("Limit reached until 21:00"). Its tones; with one
  // action, several, a cross; an action that runs; words that wrap; where its buttons leave the words
  // no room they go to a line of their own.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CodeText from '../../../src/CodeText.svelte';
  import { Ban, CircleCheck, Clock, GitBranch, Info, TriangleAlert } from '../../../src/icons';
  import Notice from '../../../src/Notice.svelte';
  import type { NoticeProps, Tone } from '../../../src/types';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const satisfies readonly Tone[];
  const ICONS = { fg: Clock, muted: Info, attention: TriangleAlert, ok: CircleCheck, error: Ban, info: Info };
  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  type Args = Omit<NoticeProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Notice',
    component: Notice,
    render: template,
    args: { label: 'Limit reached until 21:00', icon: Clock, tone: 'fg', role: 'status' },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      tone: { control: 'select', options: TONES },
      role: { control: 'inline-radio', options: ['status', 'alert'] },
      icon: { control: false },
      actions: { control: false },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <div class="w-[560px]"><Notice {...args}>{label}</Notice></div>
{/snippet}

<Story name="Playground" />

<Story
  name="Action and close"
  args={{
    icon: GitBranch,
    tone: 'attention',
    label: 'Rebasing stopped at a commit with conflicts',
    action: { label: 'Continue', onclick: nothing },
    onclose: nothing,
  }}
/>

<Story
  name="Action running"
  args={{
    icon: GitBranch,
    tone: 'attention',
    label: 'Rebasing stopped at a commit with conflicts',
    action: { label: 'Continue', busy: true, onclick: nothing },
  }}
/>

<Story name="Tones" asChild>
  <div class="grid w-[560px] gap-2">
    {#each TONES as tone (tone)}
      <Notice icon={ICONS[tone]} {tone}>A notice in the tone “{tone}”</Notice>
    {/each}
  </div>
</Story>

<!-- Several small buttons of the caller's own, then the cross. -->
<Story name="Several actions" asChild>
  <div class="w-[560px]">
    <Notice icon={Ban} tone="error" role="alert" onclose={nothing}>
      Pushing to origin/main failed: it has commits you do not have
      {#snippet actions()}
        <Button variant="quiet" size="sm">Pull</Button>
        <Button variant="ghost" size="sm">Show output</Button>
      {/snippet}
    </Notice>
  </div>
</Story>

<!-- Words that wrap over lines, a path without a place to break, and a narrow column where the
     buttons take a line of their own under the words. -->
<Story name="Long words and narrow" asChild>
  <div class="grid gap-4">
    <div class="w-[560px]">
      <Notice
        icon={GitBranch}
        tone="attention"
        action={{ label: 'Continue', onclick: nothing }}
        onclose={nothing}
      >
        Rebasing <CodeText>task/usage-ring</CodeText> onto main, stopped at a commit with a subject that is so long
        that it wraps
      </Notice>
    </div>
    <div class="w-[560px]">
      <Notice icon={Ban} tone="error" action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>
        {LONG}
      </Notice>
    </div>
    <div class="w-[280px]">
      <Notice
        icon={GitBranch}
        tone="attention"
        action={{ label: 'Continue', onclick: nothing }}
        onclose={nothing}
      >
        Rebasing stopped at a commit with conflicts
      </Notice>
    </div>
  </div>
</Story>

<!-- The action and the cross under the pointer, pressed, with the keys on them. -->
<Story name="Button states" asChild>
  <div class="grid w-[560px] gap-2">
    {#each [['hover', 'hover'], ['pressed', 'hover active'], ['focus', 'focus-visible']] as const as [name, force] (name)}
      <Notice
        icon={Clock}
        action={{ label: 'Switch', onclick: nothing }}
        onclose={nothing}
        data-force={force}
        data-force-on="button"
      >
        Buttons {name}
      </Notice>
    {/each}
  </div>
</Story>
