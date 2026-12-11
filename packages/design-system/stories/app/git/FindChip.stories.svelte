<script module lang="ts">
  // A filter of Find (FindChip): a row of its Filters menu and the menu that sets it. Empty, its icon,
  // its name and the chevron of a next step ("Author ›"); set, its value at its end and a × ("Author
  // Kim ×"), what the value leaves out in its tooltip; open, lit, its own menu beside the Filters
  // menu. In the Filters menu, as Find has it.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindChip from '$lib/components/git/find/FindChip.svelte';
  import { Branch, Calendar, User } from '../../../src/icons';
  import FindFilters from './FindFilters.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindChip',
    component: FindChip,
    render: template,
    args: { id: 'author', label: 'Author', value: '', tip: '', open: false },
    argTypes: {
      label: { control: 'text' },
      value: { control: 'text' },
      tip: { control: 'text' },
      open: { control: 'boolean' },
    },
  });
</script>

{#snippet template(args: { id: string; label: string; value?: string; tip?: string; open?: boolean })}
  <FindFilters>
    <FindChip id={args.id} icon={User} label={args.label} value={args.value} tip={args.tip} open={args.open}>
      <div class="p-3 text-base text-muted">Its menu</div>
    </FindChip>
  </FindFilters>
{/snippet}

<Story name="Playground" />

<Story name="Empty and set" asChild>
  <FindFilters>
    <FindChip id="author" icon={User} label="Author"><span></span></FindChip>
    <FindChip id="date" icon={Calendar} label="Date" value="Last 2 weeks" onclear={() => {}}>
      <span></span>
    </FindChip>
    <FindChip
      id="branch"
      icon={Branch}
      label="Branch"
      value="task/git-hunks +2"
      tip="task/usage-ring, task/portability"
      onclear={() => {}}
    >
      <span></span>
    </FindChip>
  </FindFilters>
</Story>

<Story name="A long value" args={{ value: 'Kim Lindqvist-Hernández, Sam, Alex +3', tip: 'Jo, Ana, Lee' }} />
<Story name="Open" args={{ open: true, value: 'Kim' }} />
