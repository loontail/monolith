<script lang="ts" module>
  import type { Buffer } from '$lib/workspace/editor/buffer';

  /** The last request for the bar each file's bar answered (`FindValue.asked`). */
  const taken = new WeakMap<Buffer, number>();
</script>

<script lang="ts">
  // Find and replace in the file: it floats at the top right of the text and
  // moves nothing. What is looked for is shared by the window's editors; what is replaced is one
  // undoable edit.
  import { untrack } from 'svelte';
  import { Button, FieldToggle, IconButton, Input } from '@monolith/design-system';
  import { ChevronDown, ChevronUp, X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { isMac, primaryKey } from '$lib/platform';
  import {
    closeFind,
    countMatches,
    findFrom,
    type FindValue,
    queryOf,
    replaceAll,
    replaceOne,
    setFind,
    step,
    toggleScope,
  } from '$lib/workspace/editor/find';
  import { findWords } from '$lib/workspace/editor/findWords.svelte';

  let { buffer, find }: { buffer: Buffer; find: FindValue } = $props();
  const t = i18n.t;

  let text: HTMLInputElement | null = $state(null);
  let found = $state.raw({ at: 0, total: 0, more: false });

  // Asked for (Ctrl+F, Ctrl+H): the words are ready to be typed over. A bar that was left open and
  // comes back with its tab was not asked for again, so the focus stays where it is (editorFocus).
  let asked = $derived(find.asked);
  $effect(() => {
    const n = asked;
    untrack(() => {
      if ((taken.get(buffer) ?? 0) >= n) return;
      taken.set(buffer, n);
      text?.focus();
      text?.select();
    });
  });

  // What is typed is looked for from where the caret is. Words typed in another tab only become
  // this file's query when the bar comes back: its caret stays.
  let typed = false;
  $effect(() => {
    const query = queryOf(findWords);
    untrack(() => {
      const view = buffer.view;
      const moves = typed;
      typed = true;
      if (!view || find.query.eq(query)) return;
      view.dispatch({ effects: setFind.of({ query }) });
      if (moves && query.valid) findFrom(view, view.state.selection.main.from);
    });
  });

  // How many there are, and which one is selected.
  let at = $derived({ find, cursor: buffer.doc.cursor, edits: buffer.doc.edits });
  $effect(() => {
    void at;
    return untrack(() => countMatches(buffer.state, (n, total, more) => (found = { at: n, total, more })));
  });

  let count = $derived.by(() => {
    if (findWords.text === '' || !find.query.valid) return '';
    if (found.total === 0) return t('file.find.none');
    if (found.more) return t('file.find.more');
    return found.at > 0 ? t('file.find.of', { at: found.at, total: found.total }) : String(found.total);
  });
  let invalid = $derived(findWords.text !== '' && !find.query.valid);

  const go = (dir: 1 | -1) => {
    if (buffer.view) step(buffer.view, dir);
  };
  const close = () => {
    if (buffer.view) closeFind(buffer.view);
  };

  /** Keys of the whole bar; the fields' own come after them. */
  function onkeydown(event: KeyboardEvent): void {
    const { key, altKey, ctrlKey, shiftKey, metaKey } = event;
    const toggle = {
      KeyC: 'caseSensitive',
      KeyW: 'wholeWord',
      KeyR: 'regexp',
      KeyP: 'preserveCase',
    } as const;
    if (key === 'Escape') close();
    else if (key === 'F3') go(shiftKey ? -1 : 1);
    else if (altKey && !ctrlKey && !metaKey && event.code in toggle) {
      const name = toggle[event.code as keyof typeof toggle];
      findWords[name] = !findWords[name];
    } else if (altKey && !ctrlKey && event.code === 'KeyL') {
      if (buffer.view) toggleScope(buffer.view);
    } else if (
      isMac()
        ? metaKey && altKey && !ctrlKey && event.code === 'KeyF'
        : ctrlKey && !altKey && !shiftKey && event.code === 'KeyH'
    )
      // ⌘H hides the app on macOS: Replace is ⌥⌘F there, as in the system's editors.
      show(!find.replace);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function show(replace: boolean): void {
    buffer.view?.dispatch({ effects: setFind.of({ replace }) });
  }

  function onfind(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    go(event.shiftKey ? -1 : 1);
  }

  function onreplace(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || !buffer.view) return;
    event.preventDefault();
    if (primaryKey(event) && event.altKey) replaceAll(buffer.view, findWords);
    else replaceOne(buffer.view, findWords);
  }

  let why = $derived(buffer.doc.writable ? undefined : t('file.readOnly'));
</script>

<!-- Over the text, the floating plate of tools (10 round), 8 px from the top and the right of the
     text's box: its fields and buttons of 30 stand 2 px in and are 8 round. Its rows stand on one
     grid: the fields in one column, as wide, what acts beside them in the other, so Replace's field
     and buttons end where Find's field and arrows do. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (its keys are those of what stands in it) -->
<div
  class="absolute top-2 right-2 z-sticky grid w-find-bar max-w-[calc(100%-var(--spacing)*4)] grid-cols-[minmax(0,1fr)_auto] items-center gap-0.5 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate"
  role="search"
  aria-label={t('file.find.label')}
  {onkeydown}
  data-measure="find-bar"
  data-find-bar
>
  <Input
    bind:ref={text}
    bind:value={findWords.text}
    size="sm"
    {invalid}
    placeholder={t('file.find.text')}
    aria-label={t('file.find.text')}
    class="min-w-0"
    onkeydown={onfind}
  >
    {#snippet trailing()}
      <FieldToggle
        bind:pressed={findWords.caseSensitive}
        text="Aa"
        label={t('file.find.case')}
        keys={['Alt', 'C']}
      />
      <FieldToggle
        bind:pressed={findWords.wholeWord}
        text="ab"
        label={t('file.find.word')}
        keys={['Alt', 'W']}
        class="underline underline-offset-2"
      />
      <FieldToggle
        bind:pressed={findWords.regexp}
        text=".*"
        label={t('file.find.regex')}
        keys={['Alt', 'R']}
      />
    {/snippet}
  </Input>
  <div class="flex min-w-0 items-center gap-0.5">
    <span
      class="min-w-[6ch] grow text-center text-label whitespace-nowrap text-muted tabular-nums"
      role="status"
      data-find-count
    >
      {count}
    </span>
    <IconButton
      label={t('file.find.previous')}
      keys={['Shift', 'Enter']}
      icon={ChevronUp}
      size="md"
      onclick={() => go(-1)}
    />
    <IconButton
      label={t('file.find.next')}
      keys={['Enter']}
      icon={ChevronDown}
      size="md"
      onclick={() => go(1)}
    />
    <IconButton label={t('file.find.close')} keys={['Esc']} icon={X} size="md" onclick={close} />
  </div>
  {#if find.replace}
    <Input
      bind:value={findWords.replace}
      size="sm"
      placeholder={t('file.find.replace')}
      aria-label={t('file.find.replace')}
      class="min-w-0"
      onkeydown={onreplace}
    >
      {#snippet trailing()}
        <FieldToggle
          bind:pressed={findWords.preserveCase}
          text="AB"
          label={t('file.find.preserve')}
          keys={['Alt', 'P']}
        />
      {/snippet}
    </Input>
    <div class="flex min-w-0 items-center gap-0.5">
      <Button
        size="strip"
        variant="quiet"
        {why}
        class="grow"
        onclick={() => {
          if (buffer.view) replaceOne(buffer.view, findWords);
        }}
      >
        {t('file.find.replace')}
      </Button>
      <Button
        size="strip"
        variant="quiet"
        {why}
        class="grow"
        onclick={() => {
          if (buffer.view) replaceAll(buffer.view, findWords);
        }}
      >
        {t('file.find.replaceAll')}
      </Button>
    </div>
  {/if}
</div>
