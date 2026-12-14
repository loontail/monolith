<script lang="ts">
  // A card of changed files as a tree of their folders, as an explorer shows them: the rows of the
  // list (the file's icon, its status letter, its counts) under folders that fold. The tree has the
  // keys of the Files tree (up, down, Home, End, Left, Right, Enter); a click on a file opens it, on
  // a folder folds it. It is as high as the panel lets it be, at least as high as seven rows of the
  // list, and scrolls on its own; it draws the rows that are seen. In a card a row reaches from one
  // edge of it to the other and has no corners of its own: the selected one, the one under the pointer
  // and the keys' ring are as wide as the card, rounded only where the card rounds them. In a section
  // (`PanelBody` `sections`) a row is a plate 2 px in from its sides, as the list's rows are.
  import type { Snippet } from 'svelte';
  import { CardList, sectioned, TreeRow } from '@monolith/design-system';
  import type { ChangeEntry } from '$lib/git/api';
  import { entryKey, letterOf } from '$lib/git/changes';
  import { treeLines, type TreeLine } from '$lib/git/fileTree';
  import { FILE_ROW } from './FileList.svelte';

  interface Props {
    label: string;
    entries: readonly ChangeEntry[];
    selected: (entry: ChangeEntry) => boolean;
    onopen: (entry: ChangeEntry, event: UIEvent) => void;
    ondblclick?: (entry: ChangeEntry) => void;
    /** Beside the label: its figures. */
    beside?: Snippet;
    /** Under the label: a line about all of them. */
    note?: Snippet;
    /** The label row's control. */
    head?: Snippet;
    /** The last row: what is not listed. */
    more?: string;
  }

  let { label, entries, selected, onopen, ondblclick, beside, note, head, more }: Props = $props();
  const uid = $props.id();

  /** Its rows are plates in a section, not bands across a card. */
  const plates = sectioned();
  const ROW = 28;
  /** It shows at least as much as seven rows of the list (`FileList`), px, or all of it where less. */
  const LEAST = 7 * FILE_ROW;
  /** More rows than these are drawn as they are seen. */
  const WHOLE = 200;
  const OVER = 8;

  let closed = $state.raw<ReadonlySet<string>>(new Set());
  let lines = $derived(treeLines(entries, closed, entryKey));
  /** The row the keys are at. */
  let focus = $state(0);
  /** The tree has the keyboard's focus: its row of the keys shows. */
  let keyed = $state(false);
  let box = $state<HTMLElement>();
  let height = $state(331);
  let scrollTop = $state(0);
  let windowed = $derived(lines.length > WHOLE);
  let from = $derived(windowed ? Math.max(0, Math.floor(scrollTop / ROW) - OVER) : 0);
  let to = $derived(
    windowed ? Math.min(lines.length, Math.ceil((scrollTop + height) / ROW) + OVER) : lines.length,
  );
  let shown = $derived(lines.slice(from, to));
  let at = $derived(Math.min(focus, Math.max(0, lines.length - 1)));

  const id = (i: number) => `${uid}-row-${i}`;

  function toggle(path: string, open: boolean): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new set replaces the old one
    const next = new Set(closed);
    if (open) next.delete(path);
    else next.add(path);
    closed = next;
  }

  function press(line: TreeLine, i: number, event: UIEvent): void {
    focus = i;
    if (line.entry) onopen(line.entry, event);
    else toggle(line.path, !line.open);
  }

  function keys(event: KeyboardEvent): void {
    const line = lines[at];
    let next = at;
    switch (event.key) {
      case 'ArrowDown':
        next = Math.min(lines.length - 1, at + 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, at - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = lines.length - 1;
        break;
      case 'ArrowRight':
        if (line?.kind === 'folder' && !line.open) toggle(line.path, true);
        else if (line?.kind === 'folder') next = at + 1;
        break;
      case 'ArrowLeft':
        if (line?.kind === 'folder' && line.open) toggle(line.path, false);
        else if (line && line.depth > 0)
          next = lines.slice(0, at).findLastIndex((l) => l.depth === line.depth - 1);
        break;
      case 'Enter':
      case ' ':
        if (line) press(line, at, event);
        break;
      default:
        return;
    }
    event.preventDefault();
    focus = Math.max(0, next);
    if (box) {
      const top = focus * ROW;
      if (top < box.scrollTop) box.scrollTop = top;
      else if (top + ROW > box.scrollTop + height) box.scrollTop = top + ROW - height;
    }
  }
</script>

<CardList {label} {beside} {note} action={head} fill={LEAST} data-git-files={label}>
  <!-- A tree has the keys of its rows; the one they are at is its active descendant. -->
  <div
    bind:this={box}
    bind:clientHeight={height}
    class="min-h-0 overflow-y-auto focus-inset"
    role="tree"
    aria-label={label}
    aria-activedescendant={lines.length > 0 ? id(at) : undefined}
    tabindex="0"
    onkeydown={keys}
    onfocusin={(e) => (keyed = e.target === box)}
    onfocusout={() => (keyed = false)}
    onscroll={() => (scrollTop = box?.scrollTop ?? 0)}
    data-row-ring
    data-git-scroll
    data-git-capped
    data-git-tree
    data-fill
  >
    <div
      style:padding-top={windowed ? `${from * ROW}px` : undefined}
      style:padding-bottom={windowed ? `${(lines.length - to) * ROW}px` : undefined}
    >
      {#each shown as line, k (line.key)}
        {@const i = from + k}
        {@const entry = line.entry}
        <TreeRow
          id={id(i)}
          depth={line.depth}
          kind={line.kind}
          open={line.open}
          name={line.name}
          status={entry ? letterOf(entry) : null}
          plain
          flush={!plates}
          inset={8}
          selected={entry !== null && selected(entry)}
          focused={keyed && i === at}
          onclick={(e: MouseEvent) => {
            if (e.detail <= 1) press(line, i, e);
          }}
          ondblclick={() => {
            if (entry) ondblclick?.(entry);
          }}
          data-file-row={entry ? line.key : undefined}
          data-tree-folder={entry ? undefined : line.path}
        >
          {#snippet trailing()}
            {#if entry && !entry.binary && (entry.added || entry.removed)}
              <span class="flex shrink-0 gap-1 text-label whitespace-nowrap tabular-nums">
                {#if entry.added}<span class="text-change-add">+{entry.added}</span>{/if}
                {#if entry.removed}<span class="text-change-del">−{entry.removed}</span>{/if}
              </span>
            {/if}
          {/snippet}
        </TreeRow>
      {/each}
    </div>
  </div>
  {#if more}<div class="px-[var(--row-x,var(--space-card-in))] py-2 text-label text-muted">{more}</div>{/if}
</CardList>
