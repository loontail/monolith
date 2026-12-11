<script lang="ts">
  // What a drag between an archive's tree and the Files tree carries, beside the pointer: the names,
  // and what a drop there does ("Extract into crates/runtime", "Add to src in source.zip", "Move into
  // docs" within the archive), or why it does nothing (an archive that takes no files).
  import { CutText } from '@monolith/design-system';
  import { FileTypeIcon } from '@monolith/design-system/icons';
  import { ArrowDownToLine, Ban } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import type { Drag } from '$lib/workspace/archiveDrag.svelte';
  import { archiveDrag } from '$lib/workspace/archiveDrag.svelte';
  import { namesWords } from '$lib/workspace/archives';

  let { drag }: { drag: Drag } = $props();
  const t = i18n.t;

  const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

  let names = $derived(
    namesWords(drag.source.names, t('files.archive.and'), (n) => t('files.archive.more', { n })),
  );
  let first = $derived(drag.source.names[0] ?? '');
  let words = $derived.by(() => {
    if (drag.refused)
      return drag.refused === 'signed' ? t('files.archive.drag.signed') : t('files.archive.drag.readOnly');
    if (drag.inside !== null && drag.inside !== undefined && drag.source.kind === 'archive') {
      const own = archiveDrag.zones.get(drag.source.key)?.name ?? '';
      return t('files.archive.drag.move', { folder: drag.inside ? nameOf(drag.inside) : own });
    }
    const over = drag.over;
    if (!over) return null;
    if (over.kind === 'files') {
      const root = archiveDrag.trees.get(over.base.toLowerCase());
      return t('files.archive.drag.extract', { folder: over.folder || root?.name || over.base });
    }
    const zone = archiveDrag.zones.get(over.key);
    const archive = zone?.name ?? '';
    return over.folder
      ? t('files.archive.drag.add', { folder: nameOf(over.folder), archive })
      : t('files.archive.drag.addTop', { archive });
  });
</script>

<div
  class="pointer-events-none fixed z-tip flex max-w-tip items-center gap-2 rounded-md border border-line-strong surface-card px-2.5 py-1.5 text-label shadow-pop"
  style:left="{drag.x + 14}px"
  style:top="{drag.y + 12}px"
  aria-hidden="true"
  data-archive-drag
>
  <FileTypeIcon name={first} folder={!first.includes('.')} />
  <span class="grid min-w-0">
    <CutText text={names} class="text-fg" />
    {#if words}
      <span class={cn('flex min-w-0 items-center gap-1', drag.refused ? 'text-error' : 'text-muted')}>
        {#if drag.refused}<Ban size={12} class="shrink-0" />{:else}<ArrowDownToLine
            size={12}
            class="shrink-0"
          />{/if}
        <CutText text={words} />
      </span>
    {/if}
  </span>
</div>
