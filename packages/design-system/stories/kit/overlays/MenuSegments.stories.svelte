<script module lang="ts">
  // Menu.Segments: a row of short choices inside a menu, one of them the current one (the effort
  // levels under the models). Each one's tooltip says what it does (`hint`); one that cannot be had
  // stays, faded, its tooltip says why; with `why` the whole row is so. Lit under the pointer, lit by
  // the keys; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import * as Menu from '../../../src/menu/menu';
  import MenuSegments from '../../../src/menu/MenuSegments.svelte';
  import Force from './parts/Force.svelte';
  import Live from './parts/Live.svelte';

  type Level = 'default' | 'low' | 'medium' | 'high' | 'max';
  const LEVELS: { value: Level; label: string; why?: string }[] = [
    { value: 'default', label: 'Default' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'max', label: 'Max', why: 'Not for Haiku 5.5' },
  ];
  const hint = (v: Level) => `${LEVELS.find((l) => l.value === v)?.label}: thinks as long as the level says`;
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuSegments',
    component: MenuSegments,
    render: template,
    args: { value: 'medium' },
    argTypes: {
      value: { control: 'inline-radio', options: LEVELS.map((l) => l.value) },
      why: { control: 'text' },
      label: { control: 'text' },
    },
  });
</script>

{#snippet template(args: { value: Level; why?: string; label?: string })}
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>
          Opus 5.5 · Medium
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={390}>
      <Menu.Label>Effort</Menu.Label>
      <MenuSegments {...args} items={LEVELS} {hint} onchange={nothing} />
    </Menu.Content>
  </Menu.Root>
{/snippet}

<Story name="Playground" />

<!-- While a pick goes, none can be had: the row stays, faded, each tooltip says why. -->
<Story name="Off with a reason" args={{ why: 'One moment: the last change is being applied' }} />

<!-- A pick changes the current one and closes the menu, as a pick does. -->
<Story name="Live" asChild>
  <Live value={{ level: 'low' as Level }}>
    {#snippet children(s)}
      <Menu.Root kind="pick" open>
        <Menu.Trigger>
          {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>
              {s.level}
            </Button>{/snippet}
        </Menu.Trigger>
        <Menu.Content width={390}>
          <Menu.Picks value="opus" label="Model">
            <Menu.Pick value="opus">Opus 5.5</Menu.Pick>
          </Menu.Picks>
          <Menu.Divider />
          <Menu.Label>Effort</Menu.Label>
          <Menu.Segments value={s.level} items={LEVELS} {hint} onchange={(v) => (s.level = v)} />
        </Menu.Content>
      </Menu.Root>
    {/snippet}
  </Live>
</Story>

<!-- Under the pointer one is lit (Low), under the keys another (High); the current one keeps its
     ground. -->
<Story name="Lit" asChild>
  <Force rows={{ Low: ['lit', 'hover'], High: ['lit', 'focus-visible'] }} keys>
    <Menu.Root kind="pick" open>
      <Menu.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>
            Medium
          </Button>{/snippet}
      </Menu.Trigger>
      <Menu.Content width={390}>
        <Menu.Segments label="Effort" value="medium" items={LEVELS} {hint} onchange={nothing} />
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<!-- Words that do not fit in a narrow menu. -->
<Story name="Narrow" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>
          Medium
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={220}>
      <Menu.Segments
        label="Effort"
        value="medium"
        items={[
          { value: 'default', label: 'Default for this model' },
          { value: 'medium', label: 'Medium' },
          { value: 'max', label: 'As long as it takes' },
        ]}
        onchange={nothing}
      />
    </Menu.Content>
  </Menu.Root>
</Story>
