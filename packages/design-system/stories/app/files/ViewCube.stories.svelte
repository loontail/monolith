<script module lang="ts">
  // The 3D viewer's orientation cube (the app's ViewCube), as it stands in the top right corner over
  // a model: turned as the camera looks (around the up axis, `theta`, and down from above, `phi`),
  // with Fit and the turn of the up axis under it; Fit and the turn under the pointer; off while the
  // model loads.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import ViewCube from '$lib/components/viewers/ViewCube.svelte';
  import type { ModelUp } from '$lib/viewers/protocol';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** The props, and the corner of a model it stands in. */
  type Args = {
    theta: number;
    phi: number;
    up: ModelUp;
    disabled?: boolean;
    onview: () => void;
    onfit: () => void;
    onturn: () => void;
  };

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ViewCube',
    component: ViewCube,
    render: template,
    args: { theta: 0.6, phi: 1.0, up: 'y', disabled: false, onview: fn(), onfit: fn(), onturn: fn() },
    argTypes: {
      theta: { control: { type: 'range', min: -3.14, max: 3.14, step: 0.01 } },
      phi: { control: { type: 'range', min: 0.01, max: 3.13, step: 0.01 } },
      up: { control: 'inline-radio', options: ['y', 'z'] },
    },
  });

  /** Views from the front, the side, above and between. */
  const VIEWS = [
    { name: 'front', theta: 0, phi: Math.PI / 2 },
    { name: 'right', theta: Math.PI / 2, phi: Math.PI / 2 },
    { name: 'top', theta: 0, phi: 0.01 },
    { name: 'between', theta: 0.6, phi: 1.0 },
    { name: 'from below', theta: -2.4, phi: 2.4 },
  ];
  const none = () => {};
</script>

<!-- The corner of a model's view the cube stands in. -->
{#snippet corner(args: Args, force?: string)}
  <div
    class="relative"
    style:width="140px"
    style:height="150px"
    data-force={force}
    data-force-on={force && 'button'}
  >
    <ViewCube {...args} />
  </div>
{/snippet}

{#snippet template(args: Args)}
  {@render corner(args)}
{/snippet}

<Story name="Playground" />

<Story name="Views and states" asChild>
  <Rows>
    <Row name="Views">
      {#each VIEWS as view (view.name)}
        {@render corner({
          theta: view.theta,
          phi: view.phi,
          up: 'y',
          onview: none,
          onfit: none,
          onturn: none,
        })}
      {/each}
    </Row>
    <Row name="Z up">
      {@render corner({ theta: 0.6, phi: 1.0, up: 'z', onview: none, onfit: none, onturn: none })}
    </Row>
    <Row name="Hover (Fit, up)">
      {@render corner({ theta: 0.6, phi: 1.0, up: 'y', onview: none, onfit: none, onturn: none }, 'hover')}
    </Row>
    <Row name="Off">
      {@render corner({
        theta: 0.6,
        phi: 1.0,
        up: 'y',
        disabled: true,
        onview: none,
        onfit: none,
        onturn: none,
      })}
    </Row>
  </Rows>
</Story>
