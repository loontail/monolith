<script lang="ts">
  // One tab of the terminal panel: what runs in it and where, and under the pointer the
  // mark that ends its shell. The panel hears its clicks and keys.
  import { CutText, TabClose } from '@monolith/design-system';
  import type { ShellTab } from '$lib/terminal/panel.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props {
    tab: ShellTab;
    name: string;
    active: boolean;
    /** The panel's one tab stop. */
    stop: boolean;
    onclose: () => void;
  }

  let { tab, name, active, stop, onclose }: Props = $props();
  /**
   * The name is cut at rest too (the tab is at its widest): only then is it its tooltip. Under the
   * pointer the mark takes room from every name, and a name that shows whole at rest says nothing new.
   */
  let long = $state(false);
</script>

<div
  role="tab"
  tabindex={stop ? 0 : -1}
  aria-selected={active}
  aria-controls="terminal-{tab.id}"
  aria-label={name}
  aria-keyshortcuts="Delete"
  class={cn(
    'group/tab relative flex h-control-sm max-w-pick shrink-0 items-center rounded-md px-2.5 text-label font-medium whitespace-nowrap focus-inset select-none row-press corner-md nested-0.5',
    active ? 'row-chosen text-fg' : 'text-muted hover:bg-hover hover:text-fg',
  )}
  data-measure="terminal-tab"
  data-terminal-tab={tab.id}
>
  <!-- The tab is as wide as its name; under the pointer or the keyboard's focus the name ends before the mark. -->
  <CutText text={name} bind:cut={long} class="invisible" aria-hidden="true" />
  <span
    class="absolute inset-y-0 right-2.5 left-2.5 flex items-center group-hover/tab:right-6 group-focus-visible/tab:right-6"
  >
    <CutText text={name} tip={long} data-terminal-name />
  </span>
  <!-- In its corner, in its middle and 2 from its end: the tab's 8 less 2 round (`nested-0.5`). -->
  <span
    class="absolute inset-y-0 right-0.5 hidden items-center group-hover/tab:flex group-focus-visible/tab:flex"
  >
    <TabClose {onclose} data-terminal-close />
  </span>
</div>
