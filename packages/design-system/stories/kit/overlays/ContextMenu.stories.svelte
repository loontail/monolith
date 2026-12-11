<script module lang="ts">
  // ContextMenu: the menu of a right click (`ContextMenu.Root`, `.Trigger`, `.Content`): always
  // actions, as wide in every area, its rows those of every menu; what does not apply is left out,
  // what is dangerous stands last after a line. It opens where the pointer is, by a right click,
  // Shift+F10 or the menu key. A long one (`long`: rows that name two branches) is as wide as its
  // longest row and as tall as there is room. Each story right-clicks its area once it is drawn.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Copy, FolderOpen, GitBranch, GitMerge, Pencil, Trash2 } from '../../../src/icons';
  import * as ContextMenu from '../../../src/menu/context-menu';
  import ContextMenuRoot from '../../../src/menu/ContextMenuRoot.svelte';
  import RightClick from './parts/RightClick.svelte';

  const nothing = () => undefined;
  const BRANCHES = ['main', 'release/5.5', 'task/usage-ring', 'task/resize-callers-of-the-terminal'];

  const { Story } = defineMeta({ title: 'Kit/Overlays/ContextMenu', component: ContextMenuRoot });
</script>

{#snippet area(text: string)}
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        class="grid h-[180px] w-[360px] place-items-center rounded-md border border-dashed border-line-strong text-muted"
        data-right-click
      >
        {text}
      </div>
    {/snippet}
  </ContextMenu.Trigger>
{/snippet}

<!-- A file's: open, rename, and delete last after a line. -->
<Story name="File" asChild>
  <RightClick x={120} y={40}>
    <ContextMenu.Root>
      {@render area('Right click: a file')}
      <ContextMenu.Content label="session.rs">
        <ContextMenu.Item icon={FolderOpen} onselect={nothing}>Open</ContextMenu.Item>
        <ContextMenu.Item icon={Copy} onselect={nothing}>Copy path</ContextMenu.Item>
        <ContextMenu.Item icon={Pencil} keys="F2" onselect={nothing}>Rename</ContextMenu.Item>
        <ContextMenu.Divider />
        <ContextMenu.Item icon={Trash2} keys="Del" danger onselect={nothing}>Delete</ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Root>
  </RightClick>
</Story>

<!-- The parts of every menu: a label, toggles, picks, a submenu, a wait, a failure. -->
<Story name="Every part" asChild>
  <RightClick x={60} y={20}>
    <ContextMenu.Root>
      {@render area('Right click: a branch')}
      <ContextMenu.Content label="main">
        <ContextMenu.Label>main</ContextMenu.Label>
        <ContextMenu.Item icon={GitBranch} onselect={nothing}>Check out</ContextMenu.Item>
        <ContextMenu.Sub>
          <ContextMenu.SubTrigger icon={GitMerge}>Merge into</ContextMenu.SubTrigger>
          <ContextMenu.SubContent label="Branches">
            {#each BRANCHES.slice(1) as branch (branch)}
              <ContextMenu.Item onselect={nothing}>{branch}</ContextMenu.Item>
            {/each}
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
        <ContextMenu.Divider />
        <ContextMenu.Toggle checked>Show remote branches</ContextMenu.Toggle>
        <ContextMenu.Picks value="date" label="Sort">
          <ContextMenu.Pick value="date">By date</ContextMenu.Pick>
          <ContextMenu.Pick value="name">By name</ContextMenu.Pick>
        </ContextMenu.Picks>
        <ContextMenu.Loading />
        <ContextMenu.Failed text="The tags could not be read" onretry={nothing} />
      </ContextMenu.Content>
    </ContextMenu.Root>
  </RightClick>
</Story>

<!-- Rows that name two branches: as wide as its longest row (to 420 px). -->
<Story name="Long" asChild>
  <RightClick x={30} y={30}>
    <ContextMenu.Root>
      {@render area('Right click: a commit')}
      <ContextMenu.Content label="Commit" long>
        {#each BRANCHES as branch (branch)}
          <ContextMenu.Item onselect={nothing}>Merge {branch} into task/resize-callers</ContextMenu.Item>
        {/each}
        <ContextMenu.Divider />
        <ContextMenu.Item danger onselect={nothing}>
          Delete task/resize-callers-of-the-terminal
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Root>
  </RightClick>
</Story>

<!-- Closed: what a right click on the area opens. -->
<Story name="Closed" asChild>
  <ContextMenu.Root>
    {@render area('Right click here')}
    <ContextMenu.Content label="Area">
      <ContextMenu.Item onselect={nothing}>Refresh</ContextMenu.Item>
    </ContextMenu.Content>
  </ContextMenu.Root>
</Story>
