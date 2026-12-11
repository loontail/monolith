<script lang="ts">
  // Where a file's tab cannot show its file, one page for every reason (its type, its format, its
  // size, a read that failed, a file another program holds): centred a little above the middle, the
  // glyph of a file not shown on its plate, "Can't open <name>", the reason in one plain sentence,
  // the file's type and size as its name's popover says them, then the buttons: what Monolith can do
  // here first (Show bytes, Open as text, Try again), then Show in Explorer (Finder, the file
  // manager) wherever the file has a folder. A failure and what the file is look the same; only the
  // words differ, and a failure is an alert to screen readers.
  import type { HTMLAttributes } from 'svelte/elements';
  import { Button } from '@monolith/design-system';
  import { FileOff } from '@monolith/design-system/icons';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsStat, RootInfo } from '$lib/ipc/bindings';
  import { cn } from '@monolith/design-system/utils';
  import { reveal, revealLabel } from '$lib/workspace/external';
  import { kindText } from '$lib/workspace/fileFacts';

  type Action = { label: string; busy?: boolean; onclick: () => void };

  let {
    root,
    path,
    name: given,
    stat = null,
    text,
    failed = false,
    action = null,
    class: className,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> & {
    /** The file, as the core knows it; none: there is no folder to show it in. */
    root: Pick<RootInfo, 'id'> | null;
    path: string;
    /** Its name, where the path has none (a file that is its own root). */
    name?: string;
    /** What the disk says of it: its type and size under the reason. */
    stat?: Pick<FsStat, 'kind' | 'size'> | null;
    /** Why, in one plain sentence. */
    text: string;
    /** Something went wrong (a read, a view), not what the file is. */
    failed?: boolean;
    /** What Monolith can do here instead: it comes first. */
    action?: Action | null;
  } = $props();
  const t = i18n.t;

  let name = $derived(given || path.split('/').pop() || path);
  let facts = $derived(stat ? [kindText(stat.kind), formatBytes(stat.size)].join(' · ') : '');
</script>

<div
  {...rest}
  role={failed ? 'alert' : 'status'}
  class={cn(
    'flex min-h-0 flex-1 flex-col items-center justify-center-safe overflow-y-auto px-7 pt-6 pb-10 text-center',
    className,
  )}
  data-state-view={failed ? 'error' : 'empty'}
  data-cannot-show
>
  <div
    class="grid size-big-mark shrink-0 place-items-center rounded-lg border border-line surface-card text-muted"
  >
    <FileOff size={40} class="ui-plate" />
  </div>
  <div class="mt-section max-w-full text-title font-semibold wrap-anywhere" data-cannot-show-title>
    {t('preview.cannot.title', { name })}
  </div>
  <div class="mt-1 max-w-state text-balance wrap-anywhere text-muted">{text}</div>
  {#if facts}
    <div class="mt-0.5 text-label text-faint tabular-nums" data-cannot-show-facts>{facts}</div>
  {/if}
  {#if action || root}
    <div class="mt-section flex flex-wrap items-center justify-center gap-2">
      {#if action}
        <Button variant="primary" busy={action.busy} onclick={action.onclick}>{action.label}</Button>
      {/if}
      {#if root}
        <Button variant="quiet" onclick={() => void reveal(root, path)}>{revealLabel()}</Button>
      {/if}
    </div>
  {/if}
</div>
