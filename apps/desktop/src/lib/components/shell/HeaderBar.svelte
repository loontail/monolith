<script lang="ts">
  // The header of a tab: what the tab puts there, and at its right end the
  // panel buttons (PanelButtons), unless a panel is open and has them or the tab stands beside a page.
  import type { Snippet } from 'svelte';
  import { Bar } from '$lib/components/ui';
  import { layout } from '$lib/stores';
  import PanelButtons from './PanelButtons.svelte';

  interface Props {
    /** From the left edge to the first thing, px: 22 in a chat, 18 in a file. */
    pad?: 22 | 18;
    /** The panels belong beside this tab. */
    panels?: boolean;
    children: Snippet;
    /** At the right, before the buttons. */
    end?: Snippet;
  }

  let { pad = 22, panels = true, children, end }: Props = $props();

  let buttons = $derived(panels && layout.panelShown === null && !layout.beside);
  /** At the right end, px: the buttons' place is always the same, a file's chips end as its name starts. */
  let right = $derived(buttons ? 8 : pad === 18 ? 18 : 12);
</script>

<Bar inset={pad === 18 ? 'file' : 'chat'} style="padding-right: {right}px" data-measure="header" data-header>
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
