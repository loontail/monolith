<script module lang="ts">
  // KeysText: words that name keys, as one run of text. Each placeholder of the message that `keys`
  // names is drawn as its caps, small and in the colour of the words; the others are filled from
  // `params`. An action without a chord (an empty list) draws no caps.
  import { defineMeta } from '@storybook/svelte-vite';
  import KeysText from '../../../src/KeysText.svelte';
  import type { KeysTextProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/KeysText',
    component: KeysText,
    render: template,
    args: { message: 'Saved only with {save}.', keys: { save: ['Ctrl', 'S'] } },
    argTypes: { message: { control: 'text' }, keys: { control: 'object' }, params: { control: 'object' } },
  });
</script>

{#snippet template(args: KeysTextProps)}
  <p class="max-w-[420px] text-label"><KeysText {...args} /></p>
{/snippet}

<Story name="Playground" />

<Story name="Messages" asChild>
  <Rows>
    <Row name="one chord">
      <p class="text-label">
        <KeysText message={'Saved only with {save}.'} keys={{ save: ['Ctrl', 'S'] }} />
      </p>
    </Row>
    <Row name="two, a value">
      <p class="text-label">
        <KeysText
          message={'{count} changes: {save} keeps them, {revert} drops them.'}
          params={{ count: 3 }}
          keys={{ save: ['Ctrl', 'S'], revert: ['Ctrl', 'Z'] }}
        />
      </p>
    </Row>
    <Row name="no chord">
      <p class="text-label"><KeysText message={'Saved only with {save}.'} keys={{ save: [] }} /></p>
    </Row>
  </Rows>
</Story>

<!-- In the colour of the words round it: muted, attention, error. -->
<Story name="Tones" asChild>
  <Rows>
    {#each ['text-fg', 'text-muted', 'text-attention', 'text-error'] as tone (tone)}
      <Row name={tone}>
        <p class="text-label {tone}">
          <KeysText message={'Taken by {other}: pick another.'} keys={{ other: ['Ctrl', 'Shift', 'P'] }} />
        </p>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A long message wraps between its words, never inside a chord. -->
<Story
  name="Long message"
  args={{
    message:
      'The file changed on the disk while you edited it here: {save} writes yours over it, {reload} takes the one on the disk and drops what you typed.',
    keys: { save: ['Ctrl', 'S'], reload: ['Ctrl', 'Shift', 'R'] },
  }}
/>
