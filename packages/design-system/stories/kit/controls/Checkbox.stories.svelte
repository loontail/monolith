<script module lang="ts">
  // Checkbox: a choice that is taken when the form is sent (Delete the branch too). On, off, some of
  // them (`mixed`); two sizes; off with a reason; words that wrap under their box.
  import { defineMeta } from '@storybook/svelte-vite';
  import Checkbox from '../../../src/Checkbox.svelte';
  import type { CheckboxProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = Omit<CheckboxProps, 'children'> & { text: string };

  const { Story } = defineMeta({
    title: 'Kit/Controls/Checkbox',
    component: Checkbox,
    render: template,
    args: { text: 'Delete the branch too', checked: false, size: 'md' },
    argTypes: {
      text: { control: 'text', description: 'The words (the `children` snippet).' },
      checked: { control: 'inline-radio', options: [true, false, 'mixed'] },
      size: { control: 'inline-radio', options: ['sm', 'md'] },
      why: { control: 'text' },
      ref: { control: false },
    },
  });
</script>

{#snippet template({ text, ...args }: Args)}
  <Checkbox {...args}>{text}</Checkbox>
{/snippet}

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    {#each ['md', 'sm'] as const as size (size)}
      {#each [true, false, 'mixed'] as const as checked (String(checked))}
        <Row name="{size}, {checked === 'mixed' ? 'mixed' : checked ? 'on' : 'off'}">
          <Checkbox {size} {checked}>Rest</Checkbox>
          <Checkbox {size} {checked} data-force="hover">Hover</Checkbox>
          <Checkbox {size} {checked} data-force="focus-visible">Focus</Checkbox>
          <Checkbox {size} {checked} disabled>Disabled</Checkbox>
          <Checkbox {size} {checked} why="It has unpushed commits">Reason</Checkbox>
        </Row>
      {/each}
    {/each}
    <Row name="without words">
      <Checkbox checked label="Select the row" />
      <Checkbox checked={false} label="Select the row" />
    </Row>
  </Rows>
</Story>

<Story name="Long words" asChild>
  <div class="w-64">
    <Checkbox checked>Delete the branch too, here and on the server it was pushed to, with its tags</Checkbox>
  </div>
</Story>
