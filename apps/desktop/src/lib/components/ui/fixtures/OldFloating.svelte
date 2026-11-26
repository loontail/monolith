<svelte:options runes />

<script lang="ts">
  // A menu and a popover built before the design system (overlays.dom.test.ts): the registry closes
  // them as it closes its own.
  import * as OldMenu from '../dropdown-menu';
  import * as OldPopover from '../popover';
</script>

<OldMenu.Root>
  <OldMenu.Trigger id="old-menu">Old menu</OldMenu.Trigger>
  <OldMenu.Content>
    <OldMenu.Item>One</OldMenu.Item>
  </OldMenu.Content>
</OldMenu.Root>

<OldPopover.Root>
  <OldPopover.Trigger id="old-popover">Old popover</OldPopover.Trigger>
  <OldPopover.Content>Words</OldPopover.Content>
</OldPopover.Root>
