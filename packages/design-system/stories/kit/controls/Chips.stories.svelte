<script module lang="ts">
  // Chips: a row of small choices, one chosen (a radio group, or tabs that show a part of a view).
  // A choice may be off with its reason, and carry an icon.
  import { defineMeta } from '@storybook/svelte-vite';
  import Chips from '../../../src/Chips.svelte';
  import { Eye } from '../../../src/icons';
  import type { Choice } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SCOPES: readonly Choice[] = [
    { value: 'all', label: 'All' },
    { value: 'problems', label: 'Problems' },
    { value: 'mine', label: 'Mine', why: 'Sign in to see yours' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Controls/Chips',
    component: Chips,
    args: { label: 'Events', items: SCOPES, value: 'all', role: 'radio' },
    argTypes: { role: { control: 'inline-radio', options: ['radio', 'tabs'] }, items: { control: 'object' } },
  });
</script>

<Story name="Playground" />

<Story name="As tabs" args={{ role: 'tabs', label: 'View' }} />

<Story name="States" asChild>
  <Rows>
    {#each ['radio', 'tabs'] as const as role (role)}
      {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
        <Row name="{role}, {force}">
          <Chips
            label="States"
            {role}
            value="one"
            onchange={() => undefined}
            items={[
              { value: 'one', label: 'On', icon: Eye },
              { value: 'two', label: force },
              { value: 'three', label: 'Off', disabled: true },
            ]}
            data-force={force}
            data-force-on="button:nth-child(2)"
          />
        </Row>
      {/each}
    {/each}
  </Rows>
</Story>

<Story
  name="Long words"
  args={{
    label: 'Branches',
    value: 'a',
    items: [
      { value: 'a', label: 'feature/a-long-branch-name' },
      { value: 'b', label: 'release/2026-12-the-winter-one' },
      { value: 'c', label: 'main' },
    ],
  }}
/>
