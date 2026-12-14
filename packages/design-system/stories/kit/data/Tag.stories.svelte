<script module lang="ts">
  // Tag: a word that says what a thing is or does, beside its name ("runs a program"). Three tones:
  // muted, attention (what runs on its own or could not be checked) and error. Not a control. Words
  // that do not fit are cut, the whole as its tooltip.
  import { defineMeta } from '@storybook/svelte-vite';
  import Tag from '../../../src/Tag.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const TONES = ['muted', 'attention', 'error'] as const;
  const WORDS = { muted: 'user', attention: 'runs a program', error: 'blocks chats' } as const;

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/Tag',
    component: Tag,
    args: { text: 'runs a program', tone: 'attention' },
    argTypes: { tone: { control: 'inline-radio', options: TONES }, text: { control: 'text' } },
  });
</script>

<Story name="Playground" />

<Story name="Tones" asChild>
  <Rows>
    <Row name="muted"><Tag text="parent folder" /><Tag text="read only" /></Row>
    <Row name="attention">
      <Tag text="runs a program" tone="attention" /><Tag text="not checked" tone="attention" />
    </Row>
    <Row name="error"><Tag text="blocks chats" tone="error" /><Tag text="invalid" tone="error" /></Row>
  </Rows>
</Story>

<!-- Beside a name in a row, as the app sets it. -->
<Story name="Beside a name" asChild>
  <Rows>
    {#each TONES as tone (tone)}
      <Row name={tone}>
        <span class="flex w-[320px] items-center gap-2 rounded-sm surface-card px-3 py-2 text-label">
          <span class="min-w-0 flex-1 truncate">PreToolUse hook</span>
          <Tag text={WORDS[tone]} {tone} />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Words that do not fit its room: cut with the ellipsis against them, the whole in the tooltip. -->
<Story name="Long words" asChild>
  <Rows>
    {#each [240, 140, 80] as width (width)}
      <Row name="{width} px">
        <span class="flex min-w-0 items-center" style:width="{width}px">
          <Tag text="runs a program from the parent folder of the project" tone="attention" />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
