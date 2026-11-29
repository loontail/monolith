<script lang="ts">
  // Where a file's tab cannot show its file: a centred block that says plainly which limit the file
  // is past (its size, its format, a read that failed), and the way out, Show in Explorer (Finder, the
  // file manager), first. A view of Monolith's own that still shows the file (Open as text) comes
  // before it; what else can be done (Show bytes, Try again) after it.
  import { EmptyState, ErrorState, type StateViewProps } from '$lib/components/ui';
  import type { RootInfo } from '$lib/ipc/bindings';
  import { reveal, revealLabel } from '$lib/workspace/external';

  type Action = { label: string; busy?: boolean; onclick: () => void };

  let {
    root,
    path,
    text,
    failed = false,
    instead = null,
    more = [],
    ...rest
  }: Omit<StateViewProps, 'scale' | 'text' | 'actions' | 'details'> & {
    /** The file, as the core knows it; none: there is no folder to show it in. */
    root: Pick<RootInfo, 'id'> | null;
    path: string;
    /** Which limit it is past, in one plain sentence. */
    text: string;
    /** Something went wrong (a read, a view), not what the file is. */
    failed?: boolean;
    /** Monolith's own other view of the file, which comes first. */
    instead?: Action | null;
    /** What else can be done, after Show in Explorer. */
    more?: readonly Action[];
  } = $props();

  let actions = $derived([
    ...(instead ? [instead] : []),
    ...(root ? [{ label: revealLabel(), onclick: () => void reveal(root, path) }] : []),
    ...more,
  ]);
</script>

{#if failed}
  <ErrorState scale="page" {text} {actions} {...rest} data-cannot-show />
{:else}
  <EmptyState scale="page" {text} {actions} {...rest} data-cannot-show />
{/if}
