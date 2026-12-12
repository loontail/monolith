<script module lang="ts">
  // AddRow: the last row of a card that adds another (Add a remote), as high as a setting's row.
  // Shown at the foot of a card as Settings has it; running, off with a reason, long words.
  import { defineMeta } from '@storybook/svelte-vite';
  import AddRow from '../../../src/AddRow.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/AddRow',
    component: AddRow,
    render: template,
    args: { label: 'Add a remote', onclick: () => undefined },
    argTypes: { why: { control: 'text' }, onclick: { control: false } },
  });
</script>

{#snippet template(args: import('../../../src/types').AddRowProps)}
  <div class="w-96 overflow-hidden rounded-md border border-line surface-card">
    <div class="flex h-row-setting items-center px-card text-base">origin</div>
    <AddRow {...args} />
  </div>
{/snippet}

<Story name="Playground" />

<Story name="Hover and focus" asChild>
  <div class="grid w-96 gap-4">
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <div class="overflow-hidden rounded-md border border-line surface-card">
        <AddRow label="Add a remote ({force})" onclick={() => undefined} data-force={force} />
      </div>
    {/each}
  </div>
</Story>

<!-- Under rows that lead with a mark 26 wide (a host's logo): its plus in their column. -->
<Story name="Under rows that lead with a wide mark" asChild>
  <div class="grid w-96 gap-4">
    {#each [18, 26] as const as lead (lead)}
      <div class="overflow-hidden rounded-md border border-line surface-card">
        <div class="flex h-row-setting items-center gap-3 px-card text-base">
          <span
            class="grid shrink-0 place-items-center rounded-xs bg-control text-caption"
            style:width="{lead}px"
            style:height="{lead}px"
          >
            gh
          </span>
          github.com
        </div>
        <AddRow label="Connect a host (lead {lead})" {lead} onclick={() => undefined} />
      </div>
    {/each}
  </div>
</Story>

<Story name="Running" args={{ label: 'Adding the remote', busy: true }} />

<Story name="Off with a reason" args={{ why: 'Only with a repository' }} />

<Story
  name="Long words"
  args={{ label: 'Add another remote to push the branches of this repository to, besides origin' }}
/>
