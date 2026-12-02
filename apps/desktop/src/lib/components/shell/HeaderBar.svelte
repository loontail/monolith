<script lang="ts">
  // The header of a tab: what the tab puts there, and at its right end the
  // panel buttons (PanelButtons), unless a panel is open and has them or the tab stands beside a page.
  // Its first thing stands where the first tab of the strip over it has its icon, so a title lines
  // up with the tabs.
  import type { Snippet } from 'svelte';
  import { Bar } from '$lib/components/ui';
  import { layout } from '$lib/stores';
  import PanelButtons from './PanelButtons.svelte';

  interface Props {
    /** A file's header: its parts further apart, its chips ending as far from the edge as it starts. */
    file?: boolean;
    /** The panels belong beside this tab. */
    panels?: boolean;
    children: Snippet;
    /** At the right, before the buttons. */
    end?: Snippet;
  }

  let { file = false, panels = true, children, end }: Props = $props();

  /** From the left edge to the first thing, px: the strip's 8 and its tab's 8 (TabStrip, Tab). */
  const INSET = 16;

  let buttons = $derived(panels && layout.panelShown === null && !layout.beside);
  /** At the right end, px: the buttons' place is always the same, a file's chips end as its name starts. */
  let right = $derived(buttons ? 8 : file ? INSET : 12);
</script>

<Bar
  inset={file ? 'file' : 'chat'}
  style="padding-left: {INSET}px; padding-right: {right}px"
  data-measure="header"
  data-header
>
  {@render children()}
  <!-- The room the header has to spare: what gives way first measures it. -->
  <span class="min-w-0 flex-1" data-header-room></span>
  {@render end?.()}
  {#if buttons}
    <div class="ml-1 border-l border-line pl-2.5">
      <PanelButtons />
    </div>
  {/if}
</Bar>
