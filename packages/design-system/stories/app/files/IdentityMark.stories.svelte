<script module lang="ts">
  // The mark of a browser identity (the app's IdentityMark), over the dev mocks' profiles: a profile
  // with its look, one that is gone, and Private, which keeps nothing; with its name and alone, at
  // each size.
  import { defineMeta } from '@storybook/svelte-vite';
  import IdentityMark from '$lib/components/browser/IdentityMark.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const IDENTITIES = [
    { name: 'Personal', identity: { kind: 'profile', id: 'b1' } },
    { name: 'Work', identity: { kind: 'profile', id: 'b2' } },
    { name: 'Gone', identity: { kind: 'profile', id: 'gone' } },
    { name: 'Private', identity: { kind: 'private' } },
  ] as const;
  const SIZES = [18, 20, 24] as const;

  const { Story } = defineMeta({
    title: 'App/Files & viewers/IdentityMark',
    component: IdentityMark,
    args: { identity: { kind: 'profile', id: 'b1' }, size: 18, alone: false },
    argTypes: { size: { control: 'inline-radio', options: SIZES }, identity: { control: 'object' } },
    parameters: { mocks: 'ref,browser' },
  });
</script>

<Story name="Playground" />

<Story name="Every identity" asChild>
  <Rows>
    {#each IDENTITIES as { name, identity } (name)}
      <Row {name}>
        {#each SIZES as size (size)}
          <IdentityMark {identity} {size} />
          <IdentityMark {identity} {size} alone />
        {/each}
      </Row>
    {/each}
  </Rows>
</Story>
