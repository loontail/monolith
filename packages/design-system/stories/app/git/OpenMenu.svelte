<script lang="ts">
  // A menu of Git open for a story: its rows (the app's menu component, as the story's children)
  // in a menu that opens under a button saying what it is the menu of. It shows open at first; a
  // click outside closes it, as in the window, and the button opens it again.
  import type { Snippet } from 'svelte';
  import { Button, Menu } from '../../../src';

  let {
    label,
    width,
    children,
  }: {
    /** What it is the menu of: the button's words, and the menu's name. */
    label: string;
    width?: number;
    children: Snippet;
  } = $props();

  let open = $state(true);
</script>

<Menu.Root kind="action" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}<Button {...props} variant="outline" size="sm">{label}</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content {label} {width} align="start">
    {@render children()}
  </Menu.Content>
</Menu.Root>
