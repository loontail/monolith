<script module lang="ts">
  // IdentityPicture: the picture an e-mail makes, a mirrored 5 × 5 grid of cells in one pastel on a
  // near white of its hue, cut to a circle, filling whatever holds it. A profile's colour gives the
  // pastel; without one, the address's own hue. Drawn with crisp edges at any size.
  import { defineMeta } from '@storybook/svelte-vite';
  import { RING_COLORS } from '../../../src/base/identity';
  import IdentityPicture from '../../../src/IdentityPicture.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = { email: string; color?: string | null; size: number };

  const EMAILS = [
    'sam@home.example',
    's.reed@work.example',
    'alex.morgan@example.com',
    'priya@shah.example',
    'build-bot@ci.example',
    'Yuki Tanaka',
  ];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/IdentityPicture',
    component: IdentityPicture,
    render: template,
    args: { email: 's.reed@work.example', color: null, size: 64 },
    argTypes: {
      email: { control: 'text' },
      color: { control: 'color' },
      size: {
        control: { type: 'range', min: 12, max: 160, step: 1 },
        description: 'What holds it (the story’s).',
      },
    },
  });
</script>

{#snippet template({ size, ...args }: Args)}
  <span class="block" style:width="{size}px" style:height="{size}px"><IdentityPicture {...args} /></span>
{/snippet}

<Story name="Playground" />

<!-- Each address its own picture, in its own hue and in a profile's colours. -->
<Story name="Addresses and colours" asChild>
  <Rows>
    <Row name="own hue">
      {#each EMAILS as email (email)}
        <span class="block size-10" title={email}><IdentityPicture {email} /></span>
      {/each}
    </Row>
    {#each RING_COLORS.slice(0, 4) as color (color)}
      <Row name={color}>
        {#each EMAILS as email (email)}<span class="block size-10">
            <IdentityPicture {email} {color} />
          </span>{/each}
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Whatever holds it: from 12 px, a cell about 2 px, to 120. -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="sizes">
      {#each [12, 16, 20, 24, 32, 44, 64, 120] as size (size)}
        <span class="block" style:width="{size}px" style:height="{size}px">
          <IdentityPicture email="sam@home.example" />
        </span>
      {/each}
    </Row>
  </Rows>
</Story>
