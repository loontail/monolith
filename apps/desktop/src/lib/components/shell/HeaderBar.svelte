<script lang="ts">
  // The header of a tab: what the tab puts there, and at its right end the
  // panel buttons (PanelButtons), unless a panel is open and has them or the tab stands beside a page.
  // Its first thing stands where the first tab of the strip over it has its icon, so a title lines
  // up with the tabs. What is seen ends as far from the right edge as it starts from the left: a
  // chip's or a word's edge 16 px in, a ghost icon's glyph too, its button 8 px in.
  import type { Snippet } from 'svelte';
  import { Bar } from '$lib/components/ui';
  import { layout } from '$lib/stores';
  import PanelButtons from './PanelButtons.svelte';

  interface Props {
    /** A file's header: its parts further apart. */
    file?: boolean;
    /** The panels belong beside this tab. */
    panels?: boolean;
    children: Snippet;
    /** At the right, before the buttons. */
    end?: Snippet;
  }

  let { file = false, panels = true, children, end }: Props = $props();

  /**
   * From where the strip starts to the first thing, px: the strip's 8 and its tab's 8 (TabStrip, Tab).
   * The strip starts at the left edge, or after the folded side bar's toggle (`--strip-start`, which
   * AppShell sets from TitleBar).
   */
  const INSET = 16;

  let buttons = $derived(panels && layout.panelShown === null && !layout.beside);
</script>

<!-- At the right end the inset of the left; 8 px where an icon without a ground ends it (the panel
     buttons, a menu's ⋯), whose glyph stands about 8 px into its button. -->
<Bar
  inset={file ? 'file' : 'chat'}
  ends
  style="padding-left: calc(var(--strip-start, 0px) + {INSET}px)"
  data-measure="header"
  data-header
>
  {@render children()}
  <!-- The room the header has to spare: what gives way first measures it. -->
  <span class="min-w-0 flex-1" data-header-room></span>
  {@render end?.()}
  {#if buttons}
    <div class="ml-1 border-l border-line pl-2.5" data-bar-icons>
      <PanelButtons />
    </div>
  {/if}
</Bar>
