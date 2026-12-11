<script module lang="ts">
  // Scroll bars over the content, as on a Mac (lib's scrollbars.ts, styles/scrollbars.css): no box
  // keeps room for one; a thin round thumb comes on the edge of the box the user scrolls, or whose
  // edge the pointer is in, widens there, and fades a second after the last scroll. Scroll a box, or
  // point at its right edge. The boxes here scroll themselves once as they come, as for the user
  // (`scrollsForUser`), so the picture has their bars.
  import { defineMeta } from '@storybook/svelte-vite';
  import { scrollsForUser } from '../../src/base/scrollbars';

  const { Story } = defineMeta({ title: 'Foundations/Scrollbars' });

  const LINES = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a list that is longer than its box`);

  /** Scrolls the box a little as the user would, so its bar shows. */
  function shown(box: HTMLElement) {
    requestAnimationFrame(() => {
      scrollsForUser(box);
      box.scrollBy({ top: 120, left: 80 });
    });
  }
</script>

<Story name="On the island and in a card" asChild>
  <div class="flex gap-6">
    <div class="h-80 w-72 overflow-y-auto rounded-md border border-line" use:shown>
      {#each LINES as line (line)}<p class="px-3 py-1 text-label">{line}</p>{/each}
    </div>
    <div class="h-80 w-72 overflow-y-auto rounded-md surface-card" use:shown>
      {#each LINES as line (line)}<p class="px-3 py-1 text-label">{line}</p>{/each}
    </div>
    <div class="h-80 w-72 overflow-auto rounded-md surface-side mono text-code" use:shown>
      {#each LINES as line (line)}<p class="px-3 whitespace-pre">{line} · {line}</p>{/each}
    </div>
  </div>
</Story>
