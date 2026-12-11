<script module lang="ts">
  // Tabs: underlined tabs over what they switch (a dialog's panes, a panel's). The chosen one in the
  // text's colour with a line under its words; the others muted until the pointer is on them; one
  // with a reason against it off. Over a panel and over a dialog (`inset`), the states (under the
  // pointer, pressed, the keys' focus), many tabs, long words, and staying at the top while what is
  // under them scrolls.
  import { defineMeta } from '@storybook/svelte-vite';
  import Tabs from '../../../src/Tabs.svelte';
  import type { Choice, TabsProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const ITEMS: readonly Choice[] = [
    { value: 'general', label: 'General' },
    { value: 'model', label: 'Model' },
    { value: 'rules', label: 'Rules' },
    { value: 'hooks', label: 'Hooks', why: 'Set by your organization' },
  ];
  const MANY: readonly Choice[] = [
    'Overview',
    'Session',
    'Memory',
    'Tools',
    'Servers',
    'Plugins',
    'Skills',
    'Log',
  ].map((label) => ({ value: label.toLowerCase(), label }));
  /** The tab the live ones have chosen. */
  let chosen = $state('model');

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/Tabs',
    component: Tabs,
    render: template,
    args: { label: 'Settings', items: ITEMS, value: 'model', inset: 'panel' },
    argTypes: {
      inset: { control: 'inline-radio', options: ['panel', 'dialog'] },
      value: { control: 'select', options: ITEMS.map((i) => i.value) },
      items: { control: 'object' },
      onchange: { control: false },
    },
  });
</script>

{#snippet template(args: TabsProps<string>)}
  <div class="w-[480px] rounded-md surface-card"><Tabs {...args} /></div>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- They switch: a click, or the arrows, Home and End once one has the focus. -->
<Story name="Live" asChild>
  <div class="w-[480px] rounded-md surface-card">
    <Tabs label="Settings" items={ITEMS} value={chosen} controls="tabs-live" onchange={(v) => (chosen = v)} />
    <div id="tabs-live" class="p-4 text-row text-muted">The {chosen} page.</div>
  </div>
</Story>

<!-- Over a panel (16 px in) and over a dialog (20 px in, the row reaching its edges). -->
<Story name="Insets" asChild>
  <Rows>
    <Row name="panel">
      <div class="w-[480px] rounded-md surface-card">
        <Tabs label="Panel" items={ITEMS} value="general" />
        <p class="px-4 py-3 text-row">The content starts where the first tab's words do.</p>
      </div>
    </Row>
    <Row name="dialog">
      <div class="w-[480px] rounded-lg surface-card px-dialog">
        <Tabs label="Dialog" items={ITEMS} value="general" inset="dialog" />
        <p class="py-3 text-row">The content starts where the first tab's words do.</p>
      </div>
    </Row>
  </Rows>
</Story>

<!-- A tab that is not chosen in each state; the chosen one with the keys on it. -->
<Story name="States" asChild>
  <Rows>
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name={force}>
        <div class="w-[480px] rounded-md surface-card">
          <Tabs
            label={force}
            items={ITEMS}
            value="general"
            data-force={force}
            data-force-on="[role='tab']:nth-child(2)"
          />
        </div>
      </Row>
    {/each}
    <Row name="chosen, keys">
      <div class="w-[480px] rounded-md surface-card">
        <Tabs
          label="Keys"
          items={ITEMS}
          value="general"
          data-force="focus-visible"
          data-force-on="[role='tab']:first-child"
        />
      </div>
    </Row>
    <Row name="off, plain">
      <div class="w-[480px] rounded-md surface-card">
        <Tabs
          label="Off"
          items={[
            { value: 'a', label: 'On' },
            { value: 'b', label: 'Off', disabled: true },
          ]}
          value="a"
        />
      </div>
    </Row>
  </Rows>
</Story>

<!-- Many tabs and long words in a narrow box: the row does not wrap. -->
<Story name="Many and narrow" asChild>
  <Rows>
    <Row name="many">
      <div class="w-[480px] overflow-x-auto rounded-md surface-card">
        <Tabs label="Context" items={MANY} value="memory" />
      </div>
    </Row>
    <Row name="long, 280 px">
      <div class="w-[280px] overflow-x-auto rounded-md surface-card">
        <Tabs
          label="Long"
          items={[
            { value: 'a', label: 'Everything of this project' },
            { value: 'b', label: 'Only mine' },
          ]}
          value="a"
        />
      </div>
    </Row>
  </Rows>
</Story>

<!-- They stay at the top while what is under them scrolls. -->
<Story name="Sticky" asChild>
  <div class="h-[220px] w-[480px] overflow-y-auto rounded-md surface-card">
    <Tabs label="Sticky" items={ITEMS} value="rules" />
    {#each Array.from({ length: 20 }, (_, i) => i) as i (i)}
      <p class="px-4 py-1.5 text-row">Rule {i + 1}</p>
    {/each}
  </div>
</Story>
