<script module lang="ts">
  // HandoverPlace: what one view of a Handover holds is told where it stands (`handoverPlace()`): on
  // screen (`shown`), on screen and about to give way (`going`), given way and unseen where it stands
  // (`hidden`), or made unseen behind the one on screen (`coming`). What acts on the page by itself
  // asks first (a viewer frame stays out of sight, an editor takes no focus). It has no element of
  // its own. Inside another, a view stands where the further of the two does. Each box here says
  // what the place tells it.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { HandoverState } from '../../../src/handover';
  import HandoverPlace from '../../../src/HandoverPlace.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import View from './parts/View.svelte';

  const STATES: HandoverState[] = ['shown', 'going', 'hidden', 'coming'];

  const { Story } = defineMeta({
    title: 'Kit/Overlays/HandoverPlace',
    component: HandoverPlace,
    render: template,
    args: { state: 'going' },
    argTypes: { state: { control: 'inline-radio', options: STATES } },
  });
</script>

{#snippet template(args: { state: HandoverState })}
  <div class="flex h-[200px] w-[360px]">
    <HandoverPlace {...args}><View name="A view" /></HandoverPlace>
  </div>
{/snippet}

<Story name="Playground" />

<!-- Each place; outside any Handover a view is on screen. -->
<Story name="Every place" asChild>
  <Rows>
    <Row name="outside">
      <div class="flex h-[120px] w-[300px]"><View name="No Handover" /></div>
    </Row>
    {#each STATES as state (state)}
      <Row name={state}>
        <div class="flex h-[120px] w-[300px]">
          <HandoverPlace {state}><View name="A view" /></HandoverPlace>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Inside another: a view on screen inside one that is going is going too; one coming inside one on
     screen is coming. -->
<Story name="Inside another" asChild>
  <Rows>
    {#each [['going', 'shown'], ['shown', 'coming'], ['hidden', 'going']] as const as [outer, inner] (outer + inner)}
      <Row name="{outer} > {inner}">
        <div class="flex h-[120px] w-[300px]">
          <HandoverPlace state={outer}>
            <HandoverPlace state={inner}><View name="{inner} in {outer}" /></HandoverPlace>
          </HandoverPlace>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>
