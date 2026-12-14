<script module lang="ts">
  // ChoiceTiles: one of a few, as tiles side by side. A mark (an icon or a leading snippet) and a
  // name with its detail, or a picture over its name (Settings, Appearance). One to four columns;
  // chosen, under the pointer, the keys' focus, off, off with a reason (and chosen but off); names
  // and details that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChoiceTiles from '../../../src/ChoiceTiles.svelte';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import { Bot, Sparkle, Terminal } from '../../../src/icons';
  import type { Choice } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const OPEN: Choice[] = [
    { value: 'chat', label: 'Chat', icon: Sparkle, detail: 'Beside this one' },
    { value: 'terminal', label: 'Terminal', icon: Terminal, detail: 'In the folder' },
    { value: 'agent', label: 'Agent', icon: Bot, detail: 'Not yet', why: 'This account has no agents' },
  ];
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Fields/ChoiceTiles',
    component: ChoiceTiles,
    args: { label: 'What to open', items: OPEN, value: 'chat', columns: 3, class: 'w-[520px]' },
    argTypes: {
      columns: { control: 'inline-radio', options: [1, 2, 3, 4] },
      items: { control: 'object' },
      value: { control: 'text' },
    },
  });
</script>

{#snippet dusk()}
  <span class="flex h-full" data-theme="dark">
    <span class="w-[30%] border-r border-line surface-side"></span><span class="flex-1 surface-ground"></span>
  </span>
{/snippet}
{#snippet fog()}
  <span class="flex h-full" data-theme="light">
    <span class="w-[30%] surface-side"></span><span class="flex-1 surface-ground"></span>
  </span>
{/snippet}
{#snippet work()}<AccountAvatar letter="W" color={AVATAR_COLORS[1] ?? ''} size={26} />{/snippet}
{#snippet personal()}<AccountAvatar letter="P" color={AVATAR_COLORS[2] ?? ''} size={26} />{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Nothing chosen" args={{ value: null }} />

<!-- A picture over each name: the theme a tile is a picture of. -->
<Story name="Pictures" asChild>
  <ChoiceTiles
    label="Theme"
    columns={2}
    class="w-[420px]"
    value="dark"
    onchange={keep}
    items={[
      { value: 'dark', label: 'Dusk', preview: dusk },
      { value: 'light', label: 'Fog', preview: fog },
    ]}
  />
</Story>

<!-- A mark of its own leads the name: an account's avatar. -->
<Story name="Leading marks" asChild>
  <ChoiceTiles
    label="Account"
    class="w-[474px]"
    value="personal"
    onchange={keep}
    items={[
      { value: 'work', label: 'Work', leading: work, detail: 'sam@example.com' },
      { value: 'personal', label: 'Personal', leading: personal, detail: 'sam.personal@example.com' },
    ]}
  />
</Story>

<!-- Each tile's state: chosen, under the pointer, pressed, the keys' focus, off, chosen but off. -->
<Story name="States" asChild>
  <Rows>
    <Row name="hover">
      <ChoiceTiles
        label="Hover"
        columns={3}
        class="w-[520px]"
        value="a"
        onchange={keep}
        items={[
          { value: 'a', label: 'Chosen', icon: Sparkle },
          { value: 'b', label: 'Hover', icon: Terminal },
          { value: 'c', label: 'Rest', icon: Bot },
        ]}
        data-force="hover"
        data-force-on="[role='radio']:nth-child(2)"
      />
    </Row>
    <Row name="pressed">
      <ChoiceTiles
        label="Pressed"
        columns={3}
        class="w-[520px]"
        value="a"
        onchange={keep}
        items={[
          { value: 'a', label: 'Chosen', icon: Sparkle },
          { value: 'b', label: 'Pressed', icon: Terminal },
          { value: 'c', label: 'Rest', icon: Bot },
        ]}
        data-force="hover active"
        data-force-on="[role='radio']:nth-child(2)"
      />
    </Row>
    <Row name="focus">
      <ChoiceTiles
        label="Focus"
        columns={3}
        class="w-[520px]"
        value="a"
        onchange={keep}
        items={[
          { value: 'a', label: 'Chosen', icon: Sparkle },
          { value: 'b', label: 'Focus', icon: Terminal },
          { value: 'c', label: 'Rest', icon: Bot },
        ]}
        data-force="focus-visible"
        data-force-on="[role='radio']:nth-child(2)"
      />
    </Row>
    <Row name="off">
      <ChoiceTiles
        label="Off"
        columns={3}
        class="w-[520px]"
        value="a"
        onchange={keep}
        items={[
          { value: 'a', label: 'Chosen', icon: Sparkle },
          { value: 'b', label: 'Off', icon: Terminal, disabled: true },
          { value: 'c', label: 'Why', icon: Bot, detail: 'Not yet', why: 'This account has no agents' },
        ]}
      />
    </Row>
    <Row name="chosen, off">
      <ChoiceTiles
        label="Chosen, off"
        columns={3}
        class="w-[520px]"
        value="a"
        onchange={keep}
        items={[
          { value: 'a', label: 'Chosen, off', icon: Sparkle, why: 'Set by your organization' },
          { value: 'b', label: 'Rest', icon: Terminal },
          { value: 'c', label: 'Rest', icon: Bot },
        ]}
      />
    </Row>
  </Rows>
</Story>

<!-- One to four columns, and words that do not fit. -->
<Story name="Columns and long words" asChild>
  <Rows>
    {#each [1, 2, 4] as const as columns (columns)}
      <Row name={`${columns} columns`}>
        <ChoiceTiles
          label="Columns"
          {columns}
          class={columns === 1 ? 'w-[220px]' : 'w-[520px]'}
          value="chat"
          onchange={keep}
          items={[
            { value: 'chat', label: 'Chat', icon: Sparkle },
            { value: 'terminal', label: 'Terminal', icon: Terminal },
            { value: 'agent', label: 'Agent', icon: Bot },
            { value: 'other', label: 'Other', icon: Bot },
          ].slice(0, columns === 1 ? 2 : 4)}
        />
      </Row>
    {/each}
    <Row name="long">
      <ChoiceTiles
        label="Long"
        columns={2}
        class="w-[360px]"
        value="a"
        onchange={keep}
        items={[
          {
            value: 'a',
            label: 'A name much longer than its tile',
            icon: Sparkle,
            detail: 'And a detail that runs on past it too',
          },
          { value: 'b', label: 'Short', icon: Terminal, detail: 'Fits' },
        ]}
      />
    </Row>
  </Rows>
</Story>
