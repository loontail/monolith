<script lang="ts">
  // The head of a tab's pane (a file, a document): a `Bar` of 44 on the sheet, no line at rest (its
  // pane draws one at its foot while it is scrolled or split: `data-pane`), what the tab puts there,
  // 16 px in from the sheet's edge, and at its right end what `end` puts there. What is seen ends as
  // far from the right edge as it starts from the left: a chip's or a word's edge 16 px in, a ghost
  // icon's glyph too, its button 8 px in. The panel buttons stand in the frame row (TitleBar).
  import type { Snippet } from 'svelte';
  import { Bar } from '$lib/components/ui';

  interface Props {
    /** A file's header: its parts further apart. */
    file?: boolean;
    /**
     * @deprecated The panel buttons stand in the frame row: accepted and unused, until nothing
     * passes it.
     */
    panels?: boolean;
    children: Snippet;
    /** At the right. */
    end?: Snippet;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- deprecated, still passed
  let { file = false, panels, children, end }: Props = $props();
</script>

<!-- 16 px in from the sheet's edge, whatever the inset gives its right end. -->
<Bar inset={file ? 'file' : 'chat'} ends style="padding-left: 16px" data-measure="header" data-header>
  {@render children()}
  <!-- The room the header has to spare: what gives way first measures it. -->
  <span class="min-w-0 flex-1" data-header-room></span>
  {@render end?.()}
</Bar>
