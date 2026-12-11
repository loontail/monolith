<script module lang="ts">
  // HostLogo: a Git host by its own mark, in its own colour for the theme (GitHub's is the text's).
  // `tile`: on a 26 px square of the selected ground, a row's leading mark; `plain`: in the colour of
  // the words beside it (a filled button). With a `label` it is read out.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import HostLogo from '../../../src/HostLogo.svelte';
  import type { HostLogoProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { SURFACES } from './samples';

  const KINDS = ['github', 'gitlab'] as const;
  const SIZES = [10, 12, 14, 16, 18] as const satisfies readonly NonNullable<HostLogoProps['size']>[];
  const NAMES = { github: 'GitHub', gitlab: 'GitLab' } as const;

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/HostLogo',
    component: HostLogo,
    args: { kind: 'github', size: 16, tile: false, plain: false, label: 'GitHub' },
    argTypes: {
      kind: { control: 'inline-radio', options: KINDS },
      size: { control: 'select', options: SIZES },
    },
  });
</script>

<Story name="Playground" />

<Story name="Sizes and kinds" asChild>
  <Rows>
    {#each KINDS as kind (kind)}
      <Row name={kind}>
        {#each SIZES as size (size)}<HostLogo {kind} {size} />{/each}
        <HostLogo {kind} tile label={NAMES[kind]} />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- As a row's leading mark, beside its name, and plain on a filled button. -->
<Story name="Where it stands" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="flex w-[260px] items-center gap-2 rounded-sm p-2 text-label {surface.cls}">
          <HostLogo kind="github" tile /><span class="flex-1">GitHub</span>
          <HostLogo kind="gitlab" tile /><span class="flex-1">GitLab</span>
        </span>
      </Row>
    {/each}
    <Row name="plain">
      {#each KINDS as kind (kind)}
        <Button variant="primary">
          {#snippet leading()}<HostLogo {kind} plain />{/snippet}
          Sign in with {NAMES[kind]}
        </Button>
      {/each}
    </Row>
  </Rows>
</Story>
