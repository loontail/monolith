<script lang="ts">
  // The head of a tab's pane (a file, a document): a `Bar` of 44 on the sheet, no line at rest (its
  // pane draws one at its foot while it is scrolled or split: `data-pane`), what the tab puts there,
  // 16 px in from the sheet's edge (a file's 18, over its editor's gutter), and at its right end what
  // `end` puts there. What is seen ends 16 px from the right edge: a chip's or a word's edge; a ghost
  // icon button there stands in the island's corner, 6 px from its end as from its top, 32 high and
  // its island's 14 less 6 round (`Bar` `ends`). The panel buttons stand in the frame row (TitleBar).
  import type { Snippet } from 'svelte';
  import { Bar } from '$lib/components/ui';

  interface Props {
    /** A file's header: its parts further apart. */
    file?: boolean;
    children: Snippet;
    /** At the right. */
    end?: Snippet;
  }

  let { file = false, children, end }: Props = $props();
</script>

<!-- 16 px in from the sheet's edge, whatever the inset gives its right end; a file's 18, where the
     editor's gutter starts its numbers under it. -->
<Bar
  inset={file ? 'file' : 'chat'}
  ends
  style={file ? undefined : 'padding-left: 16px'}
  data-measure="header"
  data-header
>
  {@render children()}
  <!-- The room the header has to spare: what gives way first measures it. -->
  <span class="min-w-0 flex-1" data-header-room></span>
  {@render end?.()}
</Bar>
