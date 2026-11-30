<script lang="ts">
  // A card of changed files: the groups of a pane, the files of a
  // commit or a stash. A long one draws the rows that are seen; one with something under it is so high
  // at most and scrolls on its own (`capped`); one that fills is as high as the panel lets it be, down
  // to so many rows, and scrolls on its own (`fill`). The arrows go from row to row, also into the
  // next list of the pane. A grid (a list box's option cannot hold buttons): each row
  // says whether it is selected and has the file's full name, and holds its buttons in its cells.
  import type { Snippet } from 'svelte';
  import { CardList, FileRow, Tip, type FileRowProps } from '$lib/components/ui';
  import type { ChangeEntry } from '$lib/git/api';
  import { entryKey, letterOf, split } from '$lib/git/changes';
  import { conflictText, fileLabel } from '$lib/git/words';
  import { visibleText } from '$lib/cards/visibleText';

  interface Props {
    label: string;
    entries: readonly ChangeEntry[];
    selected: (entry: ChangeEntry) => boolean;
    /** The row's button. */
    action?: (entry: ChangeEntry) => FileRowProps['action'];
    /** The button that opens the file in Edit, shown on the row pointed at or that the keys are on. */
    edit?: (entry: ChangeEntry) => FileRowProps['action'];
    onopen: (entry: ChangeEntry, event: MouseEvent) => void;
    ondblclick?: (entry: ChangeEntry) => void;
    /** The label row's button. */
    head?: Snippet;
    /** Beside the label: its figures. */
    beside?: Snippet;
    /** Under the label: a line about all of them. */
    note?: Snippet;
    /** The last row: what is not listed. */
    more?: string;
    /** It is the first list of its pane: Tab stops at its first row. */
    first?: boolean;
    /** Ctrl and Shift select several, which the row button, Space and the menu act on. */
    multiple?: boolean;
    /** Something stands under it that a long list would push away: it scrolls on its own. */
    capped?: boolean;
    /**
     * It is as high as the panel it stands in lets it be, down to this many rows (all where they are
     * fewer), and scrolls on its own (`CardList`).
     */
    fill?: number;
  }

  let {
    label,
    entries,
    selected,
    action,
    edit,
    onopen,
    ondblclick,
    head,
    beside,
    note,
    more,
    first = false,
    multiple = false,
    capped = false,
    fill,
  }: Props = $props();

  const HEIGHT = 38;
  /** More rows than these are drawn as they are seen. */
  const WHOLE = 200;
  const OVER = 8;

  let box = $state<HTMLElement>();
  let from = $state(0);
  let to = $state(40);
  let windowed = $derived(entries.length > WHOLE);
  let shown = $derived(windowed ? entries.slice(from, to) : entries);

  $effect(() => {
    if (!windowed || !box) return;
    const rows = box;
    const scroller = rows.closest<HTMLElement>('[data-git-scroll]');
    if (!scroller) return;
    const look = () => {
      const top = scroller.getBoundingClientRect().top - rows.getBoundingClientRect().top;
      const seen = Math.ceil(scroller.clientHeight / HEIGHT);
      const at = Math.max(0, Math.min(entries.length - seen, Math.floor(top / HEIGHT)));
      from = Math.max(0, at - OVER);
      to = Math.min(entries.length, at + seen + OVER);
    };
    look();
    const size = new ResizeObserver(look);
    size.observe(scroller);
    scroller.addEventListener('scroll', look, { passive: true });
    return () => {
      size.disconnect();
      scroller.removeEventListener('scroll', look);
    };
  });

  function rowOf(entry: ChangeEntry) {
    const { name, folder } = split(entry.path);
    const letter = letterOf(entry);
    return {
      name: visibleText(name),
      folder: visibleText(folder),
      letter,
      from: entry.from === null ? undefined : visibleText(entry.from),
      label: fileLabel({ ...entry, name, folder, letter }),
      tip: entry.conflict ? conflictText(entry.conflict) : '',
    };
  }
</script>

<CardList
  {label}
  {beside}
  {note}
  action={head}
  fill={fill === undefined ? undefined : fill * HEIGHT}
  data-git-files={label}
>
  {#if fill !== undefined}
    <div class="min-h-0 overflow-y-auto" data-git-scroll data-git-capped data-fill>{@render rows()}</div>
  {:else if capped}
    <!-- Eight rows and a half: the cut one says there are more. -->
    <div class="max-h-[331px] overflow-y-auto" data-git-scroll data-git-capped>{@render rows()}</div>
  {:else}
    {@render rows()}
  {/if}
  {#if more}<div class="px-[13px] py-2 text-label text-muted">{more}</div>{/if}
</CardList>

{#snippet rows()}
  <div
    bind:this={box}
    class="rows"
    role="grid"
    aria-label={label}
    aria-multiselectable={multiple}
    style:padding-top={windowed ? `${from * HEIGHT}px` : undefined}
    style:padding-bottom={windowed
      ? `${(entries.length - Math.min(to, entries.length)) * HEIGHT}px`
      : undefined}
  >
    {#each shown as entry, i (entryKey(entry))}
      {@const row = rowOf(entry)}
      <Tip text={row.tip}>
        {#snippet children({ props })}
          <FileRow
            {...props}
            grid
            status={row.letter}
            from={row.from}
            name={row.name}
            path={row.folder}
            added={entry.added}
            removed={entry.removed}
            binary={entry.binary}
            selected={selected(entry)}
            label={row.label}
            tab={first && i === 0 ? 0 : -1}
            action={action?.(entry)}
            extra={edit?.(entry)}
            onclick={(e) => onopen(entry, e)}
            ondblclick={() => ondblclick?.(entry)}
            data-file-row={entryKey(entry)}
            data-measure="git-file"
          />
        {/snippet}
      </Tip>
    {/each}
  </div>
{/snippet}

<style>
  .rows > :global(* + *) {
    border-top: 1px solid var(--line);
  }
</style>
