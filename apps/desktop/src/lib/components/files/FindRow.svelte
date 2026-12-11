<script lang="ts">
  // One row of the results: a group's label, a name match, "Show more", a file,
  // a match line, a line around it, a gap, or a note at the top or the end. The current row has its
  // actions (Replace with Replace on, Dismiss); a row that cannot be replaced says why with a lock.
  import { visibleText } from '@monolith/design-system/visibleText';
  import {
    Button,
    CutParts,
    CutText,
    ELLIPSIS,
    IconButton,
    StatusLetter,
    Tip,
    type CutPart,
  } from '@monolith/design-system';
  import { ChevronRight, FileTypeIcon, Lock, Replace, ReplaceAll, X } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import type { SearchLine } from '$lib/ipc/bindings';
  import type { Blocked } from '$lib/workspace/find/plan';
  import { lineParts } from '$lib/workspace/find/preview';
  import type { NoteKind, Row } from '$lib/workspace/find/rows';
  import { splitPath } from '$lib/workspace/quickOpen';
  import type { Letter } from '$lib/workspace/treeMarks';

  interface Props {
    row: Row;
    /** It is the current row. */
    current: boolean;
    /** The width of the line numbers, the list's (`numberWidth`). */
    numbers: string;
    /** Replace is on: matches show what replaces them. */
    replacing: ((matched: string) => string) | null;
    /** Why its file is not replaced here. */
    blocked: Blocked | null;
    letter: Letter | null;
    /** Words of a note, and its one action. */
    note: { text: string; action: { label: string; run: () => void } | null } | null;
    busy: boolean;
    onreplace: () => void;
    ondismiss: () => void;
  }

  let { row, current, numbers, replacing, blocked, letter, note, busy, onreplace, ondismiss }: Props =
    $props();
  const t = i18n.t;

  const LOCK: Readonly<Record<Blocked, MessageKey>> = {
    guarded: 'find.lock.guarded',
    lossy: 'find.lock.lossy',
    readOnly: 'find.lock.readOnly',
  };
  const LETTER: Readonly<Record<Letter, 'A' | 'M' | 'R' | 'D' | '!'>> = {
    A: 'A',
    M: 'M',
    R: 'R',
    D: 'D',
    '!': '!',
  };

  /** The parts of a name that matched: 600. */
  function nameParts(
    text: string,
    positions: readonly number[],
    from: number,
  ): { text: string; hit: boolean }[] {
    const out: { text: string; hit: boolean }[] = [];
    const hits = new Set(positions.map((p) => p - from));
    for (let i = 0; i < text.length; i++) {
      const hit = hits.has(i);
      const last = out[out.length - 1];
      if (last && last.hit === hit) last.text += text[i];
      else out.push({ text: text[i] ?? '', hit });
    }
    return out;
  }

  /** A match line as parts: the lead that says it starts further in, its matches, what replaces them. */
  function matchLine(line: SearchLine): CutPart[] {
    const parts = lineParts(line.preview, line.previewStart, line.matches, blocked ? null : replacing);
    const match = cn(
      'rounded-xs text-fg',
      replacing && !blocked ? 'bg-diff-del line-through' : current ? 'bg-find-current' : 'bg-find',
    );
    return [
      ...(line.cutBefore ? [{ text: ELLIPSIS, class: 'text-faint' }] : []),
      ...parts.map((part) => ({
        text: visibleText(part.text),
        class:
          part.kind === 'match'
            ? match
            : part.kind === 'insert'
              ? 'rounded-xs bg-diff-add text-fg'
              : undefined,
      })),
    ];
  }
</script>

{#snippet folder(dir: string)}
  {#if dir}
    <CutText
      text={visibleText(dir.replace(/\/$/u, ''))}
      at="start"
      align="start"
      tip
      class="flex-1 text-faint"
    />
  {:else}
    <span class="min-w-0 flex-1"></span>
  {/if}
{/snippet}

{#snippet actions(replaceLabel: string)}
  {#if replacing && !blocked}
    <IconButton
      label={replaceLabel}
      icon={row.kind === 'file' ? ReplaceAll : Replace}
      size="xs"
      disabled={busy}
      tabindex={-1}
      onclick={(e: MouseEvent) => {
        e.stopPropagation();
        onreplace();
      }}
      data-find-row-replace
    />
  {/if}
  <IconButton
    label={t('find.dismiss')}
    keys={['Del']}
    icon={X}
    size="xs"
    tabindex={-1}
    onclick={(e: MouseEvent) => {
      e.stopPropagation();
      ondismiss();
    }}
    data-find-row-dismiss
  />
{/snippet}

{#snippet lock()}
  {#if replacing && blocked}
    <Tip text={t(LOCK[blocked])}>
      {#snippet children({ props })}
        <span {...props} class="grid shrink-0 place-items-center text-faint" data-find-lock={blocked}>
          <Lock size={14} />
        </span>
      {/snippet}
    </Tip>
  {/if}
{/snippet}

{#if row.kind === 'label'}
  <div
    class="flex h-row-tree items-center pl-row-x text-label font-semibold text-muted"
    data-find-label={row.label}
  >
    {t(row.label === 'names' ? 'find.names' : 'find.text')}
  </div>
{:else if row.kind === 'name'}
  {@const parts = splitPath(row.item.path)}
  <div
    class="flex h-row-tree items-center gap-icon pr-2.5 pl-row-x text-row text-fg"
    data-find-name={row.item.path}
  >
    <FileTypeIcon name={parts.name} />
    <CutParts
      parts={nameParts(parts.name, row.item.positions, parts.dir.length).map((part) => ({
        text: visibleText(part.text),
        class: part.hit ? 'font-semibold text-fg' : undefined,
      }))}
      tip
    />
    {@render folder(parts.dir)}
    {#if letter}<StatusLetter status={LETTER[letter]} />{/if}
  </div>
{:else if row.kind === 'more'}
  <div
    class="flex h-row-tree items-center pl-[calc(var(--space-row-x)+--spacing(4)+var(--space-icon))] text-row text-muted"
    data-find-more
  >
    {t('find.more')}
  </div>
{:else if row.kind === 'file'}
  {@const parts = splitPath(row.file.path)}
  <div
    class="flex h-row-tree items-center gap-icon pr-1.5 pl-row-x text-row text-fg"
    data-find-file={row.file.path}
  >
    <ChevronRight size={14} class="shrink-0 text-muted chevron-turn" data-open={row.open || undefined} />
    <FileTypeIcon name={parts.name} />
    <CutText text={visibleText(parts.name)} tip class="text-fg" />
    {@render folder(parts.dir)}
    {@render lock()}
    {#if current}
      {@render actions(t('find.replaceFile'))}
    {:else if letter}
      <StatusLetter status={LETTER[letter]} />
    {/if}
  </div>
{:else if row.kind === 'line' || row.kind === 'context'}
  {@const context = row.kind === 'context'}
  <div
    class={cn(
      'flex h-6 items-center gap-2.5 pr-1.5 pl-2.5 font-mono text-code whitespace-pre',
      context ? 'text-faint' : 'text-fg',
    )}
    data-find-line={context ? undefined : row.line.line}
    data-find-context={context ? row.line.line : undefined}
  >
    <span class="shrink-0 text-right text-faint tabular-nums" style:width={numbers}>{row.line.line}</span>
    <!-- The line is drawn as it is, its spaces kept. -->
    <CutParts
      parts={row.kind === 'context' ? [{ text: visibleText(row.line.text) }] : matchLine(row.line)}
      pre
      class="flex-1"
    />
    {#if !context}
      {@render lock()}
      {#if current}{@render actions(t('find.replaceHere'))}{/if}
    {/if}
  </div>
{:else if row.kind === 'gap'}
  <div class="h-2" aria-hidden="true"></div>
{:else if row.kind === 'note' && note}
  <div
    class="flex h-row-tree items-center gap-2 pr-1.5 pl-row-x text-label text-muted"
    data-find-note={row.note satisfies NoteKind}
  >
    <CutText text={note.text} tip />
    {#if note.action}
      {@const action = note.action}
      <Button
        size="sm"
        variant="ghost"
        tabindex={-1}
        onclick={(e: MouseEvent) => {
          // The row's own click would run it again.
          e.stopPropagation();
          action.run();
        }}
        data-find-note-action
      >
        {action.label}
      </Button>
    {/if}
  </div>
{/if}
