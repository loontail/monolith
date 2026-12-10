<script lang="ts">
  // One tab of the terminal panel: what runs in it and where, and under the pointer the
  // mark that ends its shell. The panel hears its clicks and keys.
  import { CutText, TabClose } from '$lib/components/ui';
  import type { ShellTab } from '$lib/terminal/panel.svelte';
  import { cn } from '$lib/utils';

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
    'group/tab relative flex h-control-sm max-w-[230px] shrink-0 items-center rounded-md px-[9px] text-label font-medium whitespace-nowrap focus-inset select-none row-press corner-md nested-[3px]',
    active ? 'row-chosen text-fg' : 'text-muted hover:bg-hover hover:text-fg',
  )}
  data-measure="terminal-tab"
  data-terminal-tab={tab.id}
>
  <!-- The tab is as wide as its name; under the pointer the name ends before the mark. -->
  <CutText text={name} bind:cut={long} class="invisible" aria-hidden="true" />
  <span class="absolute inset-y-0 right-[9px] left-[9px] flex items-center group-hover/tab:right-[25px]">
    <CutText text={name} tip={long} data-terminal-name />
  </span>
  <!-- In its corner, 3 px from its end as from its top: the tab's 8 less 3 round (`nested-[3px]`). -->
  <span class="absolute top-[3px] right-[3px] hidden group-hover/tab:block">
    <TabClose {onclose} data-terminal-close />
  </span>
</div>
