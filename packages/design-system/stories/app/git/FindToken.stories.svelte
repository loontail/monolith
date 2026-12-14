<script module lang="ts">
  // A filter of Find as a chip before the words of its field (FindToken): its icon and what it is set
  // to, on, with the × that takes it out ("Kim ×", "7 days ×", "task/git-hunks +2 ×", the names it
  // leaves out in its tooltip); not set yet, while Pick days opens its menu, its name and a chevron.
  // In the graph's head as Find has it; its menu open under the head's line; a long value; narrow.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindToken from '$lib/components/git/find/FindToken.svelte';
  import { Bar } from '../../../src';
  import { Branch, Calendar, User } from '../../../src/icons';
  import FindMenu from './FindMenu.svelte';

  type Args = { id: string; label: string; value: string; tip: string };

  const { Story } = defineMeta({
    title: 'App/Git/FindToken',
    component: FindToken,
    render: template,
    args: { id: 'author', label: 'Author', value: 'Kim', tip: '' },
    argTypes: {
      label: { control: 'text' },
      value: { control: 'text' },
      tip: { control: 'text' },
    },
  });
</script>

{#snippet template(args: Args)}
  <Bar inset="tools">
    <FindToken
      id={args.id}
      label={args.label}
      icon={User}
      value={args.value}
      tip={args.tip}
      onclear={() => {}}
    >
      <div class="p-3 text-base text-muted">Its menu</div>
    </FindToken>
  </Bar>
{/snippet}

<Story name="Playground" />

<Story name="Set, and not yet" asChild>
  <Bar inset="tools" class="gap-1">
    <FindToken id="author" label="Author" icon={User} value="Kim" onclear={() => {}}><span></span></FindToken>
    <FindToken id="date" label="Date" icon={Calendar} value="7 days" onclear={() => {}}>
      <span></span>
    </FindToken>
    <FindToken
      id="branch"
      label="Branch"
      icon={Branch}
      value="task/git-hunks +2"
      tip="task/usage-ring, task/portability"
      onclear={() => {}}
    >
      <span></span>
    </FindToken>
    <FindToken id="date" label="Date" icon={Calendar} value="" onclear={() => {}}><span></span></FindToken>
  </Bar>
</Story>

<Story name="Under the pointer" asChild>
  <Bar inset="tools" class="gap-1" data-force-on="[data-find-chip]" data-force="hover">
    <FindToken id="author" label="Author" icon={User} value="Kim" onclear={() => {}}><span></span></FindToken>
  </Bar>
</Story>

<Story name="Focused" asChild>
  <Bar inset="tools" class="gap-1">
    <span data-force-on="[data-find-chip]" data-force="focus-visible">
      <FindToken id="author" label="Author" icon={User} value="Kim" onclear={() => {}}>
        <span></span>
      </FindToken>
    </span>
  </Bar>
</Story>

<Story name="A long value" args={{ value: 'Kim Lindqvist-Hernández, Sam, Alex +3', tip: 'Jo, Ana, Lee' }} />

<Story name="Narrow" asChild>
  <div class="w-[200px]">
    <Bar inset="tools">
      <FindToken
        id="author"
        label="Author"
        icon={User}
        value="Kim Lindqvist-Hernández, Sam, Alex +3"
        onclear={() => {}}
      >
        <span></span>
      </FindToken>
    </Bar>
  </div>
</Story>

<Story name="Its menu open" asChild>
  <FindMenu id="author" label="Author" icon={User} value="Kim">
    <div class="p-3 text-base text-muted">The authors</div>
  </FindMenu>
</Story>
