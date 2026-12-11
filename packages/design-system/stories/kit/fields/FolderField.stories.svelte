<script module lang="ts">
  // FolderField: a folder that is picked, not typed. Its label over one field that shows the path
  // (cut on the left, where it says least) with the button that opens the system's picker inside it;
  // what the folder makes, under it. Empty, chosen, with what it makes, off; its button's states;
  // long paths and narrow widths. Here the button picks the next of a few sample folders.
  import { defineMeta } from '@storybook/svelte-vite';
  import FolderField from '../../../src/FolderField.svelte';
  import type { FolderFieldProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const DEEP =
    'C:\\Users\\<user>\\source\\repos\\clients\\northwind\\infrastructure\\services\\billing-and-invoicing';
  const BASE = {
    label: 'Where',
    empty: 'No folder chosen',
    choose: 'Choose…',
    onchoose: () => undefined,
  } satisfies Omit<FolderFieldProps, 'path'>;

  const { Story } = defineMeta({
    title: 'Kit/Fields/FolderField',
    component: FolderField,
    args: { ...BASE, path: 'C:\\src', hint: 'Into C:\\src\\lighthouse', class: 'w-[360px]' },
    argTypes: {
      path: { control: 'text' },
      hint: { control: 'text' },
      disabled: { control: 'boolean' },
    },
  });
</script>

<script lang="ts">
  const PICKS = ['C:\\src', 'D:\\work\\atlas', DEEP];
  let picked = $state('');
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Empty" args={{ path: '', hint: undefined }} />

<Story name="Off" args={{ disabled: true }} />

<!-- Its button picks: each press the next of a few folders. -->
<Story name="Choosing" asChild>
  <FolderField
    {...BASE}
    class="w-[360px]"
    path={picked}
    hint={picked ? `Into ${picked}\\lighthouse` : undefined}
    onchoose={() => (picked = PICKS[(PICKS.indexOf(picked) + 1) % PICKS.length] ?? '')}
  />
</Story>

<!-- The button inside it under the pointer, pressed, with the keys' focus. -->
<Story name="Button states" asChild>
  <Rows>
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name={force}>
        <FolderField {...BASE} class="w-[320px]" path="C:\src" data-force={force} data-force-on="button" />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- A long path is cut on the left, the folder's own name kept; what it makes is cut at its end with
     its tooltip. -->
<Story name="Long paths and narrow widths" asChild>
  <Rows>
    <Row name="long">
      <FolderField {...BASE} class="w-[360px]" path={DEEP} hint={`Into ${DEEP}\\lighthouse`} />
    </Row>
    <Row name="narrow">
      <FolderField {...BASE} class="w-[220px]" path={DEEP} hint="Into the folder chosen" />
      <FolderField {...BASE} class="w-[180px]" path="" empty="No folder chosen for this project yet" />
    </Row>
    <Row name="long label">
      <FolderField
        {...BASE}
        class="w-[260px]"
        label="The folder the new project is made in, where its repository will live"
        path="C:\src"
      />
    </Row>
  </Rows>
</Story>
