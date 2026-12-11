<script module lang="ts">
  // ColorDots: one of a few colours, in a row (a browser profile's). Each has a name, its tooltip.
  // Chosen, nothing chosen, under the pointer, pressed, the keys' focus; many colours in a narrow
  // place wrap; a value that is not a colour falls back to the strong line's.
  import { defineMeta } from '@storybook/svelte-vite';
  import { IDENTITY_COLORS, RING_COLORS } from '../../../src/base/identity';
  import ColorDots from '../../../src/ColorDots.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const RINGS = RING_COLORS.map((value, i) => ({ value, label: `Colour ${i + 1}` }));
  const ALL = IDENTITY_COLORS.map((c) => ({ value: c.value, label: c.id }));
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Fields/ColorDots',
    component: ColorDots,
    args: { label: 'Colour', items: RINGS, value: RINGS[2]?.value },
    argTypes: { items: { control: 'object' }, value: { control: 'color' } },
  });
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Nothing chosen" args={{ value: undefined }} />

<!-- A dot under the pointer, pressed, with the keys' focus. -->
<Story name="States" asChild>
  <Rows>
    {#each [{ name: 'hover', force: 'hover' }, { name: 'pressed', force: 'hover active' }, { name: 'focus', force: 'focus-visible' }] as state (state.name)}
      <Row name={state.name}>
        <ColorDots
          label={state.name}
          items={RINGS}
          value={RINGS[0]?.value}
          onchange={keep}
          data-force={state.force}
          data-force-on="[role='radio']:nth-child(3)"
        />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The whole palette in a narrow place wraps; a stored value that is not a colour is drawn grey. -->
<Story name="Many and narrow" asChild>
  <Rows>
    <Row name="palette">
      <ColorDots label="Palette" items={ALL} value={ALL[5]?.value} onchange={keep} class="w-[220px]" />
    </Row>
    <Row name="not a colour">
      <ColorDots
        label="Broken"
        items={[{ value: 'not-a-colour', label: 'Broken' }, ...RINGS.slice(0, 3)]}
        value="not-a-colour"
        onchange={keep}
      />
    </Row>
  </Rows>
</Story>
