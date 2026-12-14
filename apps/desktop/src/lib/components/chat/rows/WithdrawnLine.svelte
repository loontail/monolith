<script lang="ts">
  // An answer the CLI withdrew (another model answered, or a later block replaced it): one quiet line
  // that opens to it.
  import { Pressable } from '@monolith/design-system';
  import { ChevronRight, Undo2 } from '@monolith/design-system/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    item: TextItem;
    open: boolean;
    onToggle: () => void;
  }

  let { item, open, onToggle }: Props = $props();
</script>

<div data-retracted={item.retracted}>
  <Pressable
    class="flex min-h-control-sm w-full items-center gap-icon rounded-sm text-left text-muted over:text-fg"
    aria-expanded={open}
    onclick={onToggle}
  >
    <Undo2 size={16} class="shrink-0" />
    <span>{i18n.t('work.withdrawn')}</span>
    <ChevronRight size={14} class="shrink-0 chevron-turn" data-open={open || undefined} />
  </Pressable>
  {#if open}
    <div class="pt-2"><Markdown blocks={item.blocks} class="md-muted" /></div>
  {/if}
</div>
