<script lang="ts">
  // Find's Filters menu for a story, open under a button where Find's plate stands: the rows a story
  // puts in it (its chips, FindChip) as the window has them.
  import type { Snippet } from 'svelte';
  import { Popover } from '../../../src';
  import Anchored from './Anchored.svelte';

  let { children: rows }: { children: Snippet } = $props();
</script>

<div class="flex h-[560px] justify-end">
  <Anchored label="Filters">
    {#snippet children(anchor)}
      <Popover.Root open>
        <Popover.Content {anchor} width={240} pad="list" side="bottom" align="end" label="Filters">
          {@render rows()}
        </Popover.Content>
      </Popover.Root>
    {/snippet}
  </Anchored>
</div>
