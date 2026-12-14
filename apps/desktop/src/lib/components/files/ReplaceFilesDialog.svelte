<script lang="ts">
  // The one question before files of the same name are replaced: extracting from an archive, adding
  // to one, or a drop in the Files tree. It names the files (a list that scrolls when it is long),
  // says where the old ones go and which files stay as they are. Folders are never replaced: what
  // goes into a folder of the same name goes in beside what it holds. Replace is the answer Enter
  // gives; Cancel or Escape writes nothing. Names show as the rows show them: hidden characters as
  // tokens.
  import type { Snippet } from 'svelte';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, CutText, Dialog } from '@monolith/design-system';
  import { FileTypeIcon } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    /** The files that would be replaced, as shown (the first ones). */
    names: readonly string[];
    /** How many in all. */
    count: number;
    /** Where they are: a folder's or an archive's name. */
    where: string;
    /** Where the old ones go. */
    note?: string;
    /** Which files stay as they are, or where they are, and why: a sentence. */
    kept?: string;
    /** Where nothing is replaced, what it asks instead, and its answer. */
    title?: string;
    confirm?: string;
    /** Nothing would be done: the answer is off and the question only says why. */
    blocked?: boolean;
    /** More of the question under the names (a choice, a line about the archive). */
    children?: Snippet;
    onreplace: () => void;
    oncancel: () => void;
  }

  let {
    open,
    names,
    count,
    where,
    note,
    kept,
    title,
    confirm,
    blocked = false,
    children,
    onreplace,
    oncancel,
  }: Props = $props();
  const t = i18n.t;

  let heading = $derived(
    title ?? (count === 1 ? t('files.replace.titleOne') : t('files.replace.title', { n: count })),
  );
  /** The name of a file's last part, for its icon. */
  const nameOf = (path: string) => path.split(/[\\/]/u).at(-1) ?? path;
</script>

<Dialog
  {open}
  title={heading}
  description={count === 0
    ? undefined
    : count === 1
      ? t('files.replace.thereOne', { where })
      : t('files.replace.there', { where })}
  kind="alert"
  size="sm"
  initialFocus="primary"
  onclose={oncancel}
  data-clash-dialog
>
  {#if count > 0}
    <!-- The card of what goes, a row a file; a long list scrolls in it. -->
    <ul
      class="max-h-list shrink-0 overflow-y-auto rounded-md border border-line text-row [&>*+*]:border-t [&>*+*]:border-line"
      aria-label={heading}
      data-clash-names
    >
      {#each names as name, i (i)}
        <li class="flex min-h-row-card min-w-0 items-center gap-icon px-3 py-1.5">
          <FileTypeIcon name={nameOf(name)} />
          <CutText text={visibleText(name)} tip class="flex-1" />
        </li>
      {/each}
      {#if count > names.length}
        <li class="flex min-h-row-card items-center px-3 py-1.5 text-muted">
          {t('files.archive.more', { n: count - names.length })}
        </li>
      {/if}
    </ul>
    {#if note}<p class="text-muted">{note}</p>{/if}
  {/if}
  {#if kept}<p class="text-muted" data-clash-kept>{kept}</p>{/if}
  {@render children?.()}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={oncancel}>{t('ui.cancel')}</Button>
    <Button variant="primary" hint="Enter" disabled={blocked} onclick={onreplace} data-clash-confirm>
      {confirm ?? t('files.replace')}
    </Button>
  {/snippet}
</Dialog>
