<script module lang="ts">
  // Who wrote a commit (AuthorMark): the ring of the user's profile with its picture when the
  // address is one of the profiles', else the picture the address makes in a hue of it; the host's
  // picture of the author in a repository; its name and address in its tooltip. Every size, a
  // profile's author and others, and one without an e-mail.
  import { defineMeta } from '@storybook/svelte-vite';
  import AuthorMark from '$lib/components/git-profiles/AuthorMark.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { profiles } from './profiles';

  const SIZES = [16, 20, 22, 28, 32] as const;

  const { Story } = defineMeta({
    title: 'App/Git/AuthorMark',
    component: AuthorMark,
    render: template,
    args: { name: 'Kim', email: 'kim@example.com', size: 28, bare: false },
    argTypes: { size: { control: 'inline-radio', options: SIZES } },
    parameters: { mocks: 'ref', setup: async () => ({ mine: (await profiles())[0] }) },
  });
</script>

{#snippet template(args: { name: string; email: string; size?: (typeof SIZES)[number]; bare?: boolean })}
  <AuthorMark name={args.name} email={args.email} size={args.size} bare={args.bare} />
{/snippet}

{#snippet grid(_args: unknown, { loaded }: { loaded: Record<string, unknown> })}
  {@const mine = loaded.mine as GitProfileView | undefined}
  <Rows>
    {#each SIZES as size (size)}
      <Row name={`${size}`}>
        {#if mine}<AuthorMark name={mine.authorName} email={mine.authorEmail} {size} />{/if}
        <AuthorMark name="Kim" email="kim@example.com" {size} />
        <AuthorMark name="Alex Rivera" email="alex@example.org" {size} />
        <AuthorMark name="dependabot[bot]" email="49699333+dependabot[bot]@users.noreply.github.com" {size} />
      </Row>
    {/each}
    <Row name="no e-mail"><AuthorMark name="Jo" email="" /></Row>
    <Row name="beside its name">
      <span class="flex items-center gap-2 text-base">
        <AuthorMark name="Kim" email="kim@example.com" bare />Kim
      </span>
    </Row>
  </Rows>
{/snippet}

<Story name="Playground" />
<Story name="Sizes and authors" template={grid} />
