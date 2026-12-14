<script module lang="ts">
  // Menu.Sub, Menu.SubTrigger and Menu.SubContent: a row that opens a menu of its own beside it (the
  // chevron of a next step), its first row level with the row that opened it. The pointer resting on
  // the row, a click, Enter or the arrow away from the edge open it; the arrow back and Esc close it.
  // Only menus of actions have them. Open, the row stays lit; at the window's edge it opens on the
  // other side.
  import { defineMeta } from '@storybook/svelte-vite';
  import IconButton from '../../../src/IconButton.svelte';
  import { Copy, Ellipsis, FolderOpen, GitBranch, Trash2 } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuSub from '../../../src/menu/MenuSub.svelte';

  const nothing = () => undefined;
  const BRANCHES = ['main', 'release/5.5', 'task/usage-ring', 'task/resize-callers'];

  const { Story } = defineMeta({ title: 'Kit/Overlays/MenuSub', component: MenuSub });
</script>

{#snippet menu(subOpen: boolean)}
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240}>
      <Menu.Item icon={Copy} onselect={nothing}>Copy path</Menu.Item>
      <MenuSub open={subOpen}>
        <Menu.SubTrigger icon={GitBranch}>Check out</Menu.SubTrigger>
        <Menu.SubContent label="Branches">
          <Menu.Label>Branches</Menu.Label>
          {#each BRANCHES as branch (branch)}
            <Menu.Item onselect={nothing}>{branch}</Menu.Item>
          {/each}
        </Menu.SubContent>
      </MenuSub>
      <Menu.Item icon={FolderOpen} onselect={nothing}>Show in Explorer</Menu.Item>
      <Menu.Divider />
      <Menu.Item icon={Trash2} danger onselect={nothing}>Delete</Menu.Item>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<!-- Its menu open beside the row, which stays lit. -->
<Story name="Open" asChild>{@render menu(true)}</Story>

<!-- Closed: the row with its chevron; the pointer resting on it opens it. -->
<Story name="Closed" asChild>{@render menu(false)}</Story>

<!-- At the window's right edge the submenu opens to the left. -->
<Story name="At the window's edge" asChild>
  <div class="flex justify-end">{@render menu(true)}</div>
</Story>
