<script module lang="ts">
  // Files a question names, in a card (FewFiles): three at most, each its name and then its folder,
  // and under them how many more there are, whose click shows them all in the same card, which then
  // scrolls. One file, three, forty. As a dialog has it, 420 wide.
  import { defineMeta } from '@storybook/svelte-vite';
  import FewFiles from '$lib/components/git/dialogs/FewFiles.svelte';

  const MANY = Array.from(
    { length: 40 },
    (_, i) => `crates/runtime/src/part_${String(i + 1).padStart(4, '0')}.rs`,
  );

  const { Story } = defineMeta({
    title: 'App/Git/FewFiles',
    component: FewFiles,
    render: template,
    args: { paths: ['crates/runtime/src/session.rs'], most: 3 },
    argTypes: { paths: { control: 'object' }, most: { control: 'number' } },
  });
</script>

{#snippet template(args: { paths: string[]; most?: number })}
  <div class="w-[420px]"><FewFiles paths={args.paths} most={args.most} /></div>
{/snippet}

<Story name="One file" />
<Story name="Three" args={{ paths: MANY.slice(0, 3) }} />
<Story name="Forty" args={{ paths: MANY }} />
