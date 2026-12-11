<script module lang="ts">
  // Divider: a line between things, across; with words in it; upright between the groups of a bar,
  // where it is 12 px of room and no line (still a separator to a screen reader).
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import Divider from '../../../src/Divider.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { ArrowDown, ArrowUp, RefreshCw } from '../../../src/icons';

  const LONG = 'Continued in C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers.rs, 19:42';

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Divider',
    component: Divider,
    render: template,
    args: { label: 'Continued in Claude Personal, 19:42', vertical: false },
    argTypes: { label: { control: 'text' } },
  });
</script>

{#snippet template(args: { label?: string; vertical?: boolean })}
  <div class="flex w-[480px] flex-col gap-3">
    <span>What came before.</span>
    <Divider {...args} />
    <span>What came after.</span>
  </div>
{/snippet}

<Story name="Playground" />

<Story name="Across" args={{ label: undefined }} />

<!-- Words that do not fit break anywhere and keep a piece of line on each side. -->
<Story name="Long words, narrow" asChild>
  <div class="flex w-[240px] flex-col gap-3">
    <span>What came before.</span>
    <Divider label={LONG} />
    <span>What came after.</span>
  </div>
</Story>

<!-- Upright between the groups of a bar: room, no line. The outline shows where it stands. -->
<Story name="Upright in a bar" asChild>
  <div class="flex h-bar items-center rounded-md border border-line px-1.5">
    <IconButton label="Pull" icon={ArrowDown} />
    <IconButton label="Push" icon={ArrowUp} />
    <Divider vertical class="outline-1 outline-line outline-dashed" />
    <IconButton label="Fetch" icon={RefreshCw} />
    <Divider vertical />
    <Button size="sm" variant="ghost">Stash</Button>
  </div>
</Story>
