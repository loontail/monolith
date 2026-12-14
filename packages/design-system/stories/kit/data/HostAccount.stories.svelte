<script module lang="ts">
  // HostAccount: an account on a Git host, its picture (a `data:` address only), else its first
  // letter on the pastel tile of a colour its name picks, with the host's mark at its corner. An
  // organization or a group is a rounded square, without a mark.
  import { defineMeta } from '@storybook/svelte-vite';
  import HostAccount from '../../../src/HostAccount.svelte';
  import type { HostAccountProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { PHOTOS, SURFACES } from './samples';

  const SIZES = [18, 22, 34, 40] as const satisfies readonly NonNullable<HostAccountProps['size']>[];
  const NAMES = ['sreed', 'alex-morgan', 'priya', 'mateo', 'build-bot', 'yuki', 'lena', 'omar'];
  const PICTURES = { none: null, ...Object.fromEntries(PHOTOS.map((p, i) => [`photo ${i + 1}`, p])) };

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/HostAccount',
    component: HostAccount,
    args: { name: 'sreed', kind: 'github', size: 34, square: false, picture: null, label: 'sreed on GitHub' },
    argTypes: {
      size: { control: 'select', options: SIZES },
      kind: { control: 'inline-radio', options: [null, 'github', 'gitlab'] },
      picture: { control: 'select', options: Object.keys(PICTURES), mapping: PICTURES },
    },
  });
</script>

<Story name="Playground" />

<!-- Every size: a letter and a picture, the host's mark at the corner of each. -->
<Story name="Sizes" asChild>
  <Rows>
    {#each ['github', 'gitlab', null] as const as kind (kind)}
      <Row name={kind ?? 'no host'}>
        {#each SIZES as size (size)}<HostAccount name="sreed" {kind} {size} />{/each}
        {#each SIZES as size, i (size)}<HostAccount
            name="sreed"
            {kind}
            {size}
            picture={PHOTOS[i % PHOTOS.length]}
          />{/each}
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Organizations and groups: rounded squares, no mark. -->
<Story name="Organizations" asChild>
  <Rows>
    <Row name="square">
      {#each SIZES as size (size)}<HostAccount name="atlas-org" kind="github" square {size} />{/each}
      {#each SIZES as size (size)}<HostAccount
          name="atlas-org"
          kind="gitlab"
          square
          {size}
          picture={PHOTOS[1]}
        />{/each}
    </Row>
  </Rows>
</Story>

<!-- The colour a name picks; a picture that is no `data:` address is not shown. -->
<Story name="Names and pictures" asChild>
  <Rows>
    <Row name="by name">
      {#each NAMES as name (name)}<HostAccount {name} kind="github" size={34} />{/each}
    </Row>
    <Row name="not data:">
      <HostAccount name="sreed" kind="github" size={34} picture="https://example.com/avatar.png" />
      <HostAccount name="" kind="gitlab" size={34} />
    </Row>
    {#each SURFACES as surface (surface.name)}
      <Row name="on {surface.name}">
        <span class="flex items-center gap-2 rounded-sm p-2 text-label {surface.cls}">
          <HostAccount name="sreed" kind="github" size={22} />sreed
          <HostAccount name="priya" kind="gitlab" size={22} picture={PHOTOS[0]} />priya
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
