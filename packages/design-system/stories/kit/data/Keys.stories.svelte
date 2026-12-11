<script module lang="ts">
  // Keys: the caps of a shortcut, one for each key, a chord side by side. `md` on a row of its own,
  // `sm` beside words (a menu row, a button, a line), `xs` in a tooltip. `plain` in the text's
  // colour, `muted` where they only add to a row's name, `inherit` in the colour of the words round
  // them. A cap is a faint ground of its words' colour, so it shows on any ground.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import Keys from '../../../src/Keys.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = ['md', 'sm', 'xs'] as const;
  const TONES = ['plain', 'muted', 'inherit'] as const;
  const SURFACES = [
    { name: 'ground', cls: 'surface-ground' },
    { name: 'side', cls: 'surface-side' },
    { name: 'card', cls: 'surface-card' },
    { name: 'selected', cls: 'bg-selected' },
    { name: 'hover', cls: 'bg-hover' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/Keys',
    component: Keys,
    args: { keys: ['Ctrl', 'Shift', 'G'], size: 'md', tone: 'plain' },
    argTypes: {
      keys: { control: 'object' },
      size: { control: 'inline-radio', options: SIZES },
      tone: { control: 'inline-radio', options: TONES },
    },
  });
</script>

<Story name="Playground" />

<!-- Every size in every tone: one key, a chord, keys named in words. -->
<Story name="Sizes and tones" asChild>
  <Rows>
    {#each SIZES as size (size)}
      {#each TONES as tone (tone)}
        <Row name="{size}, {tone}">
          <Keys keys={['Esc']} {size} {tone} />
          <Keys keys={['Ctrl', 'K']} {size} {tone} />
          <Keys keys={['Ctrl', 'Shift', 'G']} {size} {tone} />
          <Keys keys={['⌘', '⌥', 'Enter']} {size} {tone} />
          <Keys keys={['Ctrl', 'PageDown']} {size} {tone} />
        </Row>
      {/each}
    {/each}
  </Rows>
</Story>

<!-- On every ground the app has, and on a row that is off. -->
<Story name="On every ground" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="flex w-[280px] items-center gap-2 rounded-sm px-2 py-1.5 text-label {surface.cls}">
          <span class="flex-1">Open Git</span>
          <Keys keys={['Ctrl', 'Shift', 'G']} size="sm" tone="muted" />
        </span>
      </Row>
    {/each}
    <Row name="off">
      <span class="flex w-[280px] items-center gap-2 rounded-sm px-2 py-1.5 text-label disabled-ink">
        <span class="flex-1">Push</span>
        <Keys keys={['Ctrl', 'Shift', 'P']} size="sm" tone="muted" />
      </span>
    </Row>
  </Rows>
</Story>

<!-- Inside a button, in the colour of its words: a filled one, a quiet one. -->
<Story name="In a button and a tooltip" asChild>
  <Rows>
    <Row name="button">
      <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
      <Button hint="Esc">Cancel</Button>
    </Row>
    <Row name="tooltip">
      <span class="flex items-center gap-2 rounded-sm surface-card px-2 py-1 text-caption shadow-float">
        Find in files <Keys keys={['Ctrl', 'Shift', 'F']} size="xs" tone="muted" />
      </span>
    </Row>
  </Rows>
</Story>
