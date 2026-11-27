<script lang="ts">
  // Compare (files-editor.md 2.8): the disk on the left, read-only, and the text on the right, to
  // edit, side by side with `@codemirror/merge`. The arrows take a piece from the disk. Back and Keep
  // mine put the right side into the text as one undoable edit; nothing is written before Keep mine.
  import { syntaxHighlighting } from '@codemirror/language';
  import { MergeView } from '@codemirror/merge';
  import { Compartment, EditorState } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { onMount } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { onLook } from '$lib/theme.svelte';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { gap } from '$lib/workspace/editor/gutters';
  import { pageNonce } from '$lib/workspace/editor/setup';
  import { appHighlight, darkExtension, textTheme } from '$lib/workspace/editor/theme';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  let { buffer, doc }: { buffer: Buffer; doc: FileDoc } = $props();

  const t = i18n.t;
  let host: HTMLDivElement | undefined = $state();

  // The diff's colours (design-system.md 2.3): the disk's side is what goes, the text's what comes;
  // the changed words stronger. The text keeps the editor's colours on both, except on the changed
  // words: there the strong tint lies over the line's, and only the text colour keeps 4.5:1.
  const theme = EditorView.theme({
    '&.cm-merge-a .cm-changedLine': { backgroundColor: 'var(--diff-del)' },
    '&.cm-merge-b .cm-changedLine': { backgroundColor: 'var(--diff-add)' },
    '&.cm-merge-a .cm-changedText': { background: 'var(--diff-del-strong)' },
    '&.cm-merge-b .cm-changedText': { background: 'var(--diff-add-strong)' },
    '.cm-changedText, .cm-changedText *': { color: 'var(--fg)' },
    // The disk's side has no caret: the keys find it by the ring `focus-inset` draws.
    '&.cm-merge-a .cm-content:focus-visible': { outline: '2px solid var(--primary)', outlineOffset: '-2px' },
    '.cm-gapGutter': { width: '10px' },
    '.cm-collapsedLines': {
      background: 'var(--hover)',
      color: 'var(--fg-muted)',
      fontFamily: 'var(--font-sans)',
      fontSize: 'var(--fs-caption)',
      cursor: 'default',
    },
  });

  onMount(() => {
    if (!host || !buffer.pending) return;
    const nonce = pageNonce();
    const dark = new Compartment();
    // The editor's text style: its language and colours where it has them (not in the plain band).
    const colours = buffer.band === 'full' ? syntaxHighlighting(appHighlight) : [];
    const common = [
      lineNumbers(),
      gap(),
      buffer.c.language.get(buffer.state) ?? [],
      colours,
      dark.of(darkExtension()),
      textTheme,
      theme,
      nonce ? EditorView.cspNonce.of(nonce) : [],
    ];
    // Each side is named by its heading and reached by the keys, the one to read too.
    const named = (label: string) => EditorView.contentAttributes.of({ 'aria-label': label, tabindex: '0' });
    const merge = new MergeView({
      a: {
        doc: buffer.pending.text,
        extensions: [
          ...common,
          named(t('file.compare.disk')),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
        ],
      },
      b: { doc: buffer.state.doc, extensions: [...common, named(t('file.compare.mine'))] },
      parent: host,
      revertControls: 'a-to-b',
      highlightChanges: true,
      gutter: false,
      collapseUnchanged: { margin: 3, minSize: 8 },
      diffConfig: { scanLimit: 500, timeout: 100 },
    });
    doc.compared = () => merge.b.state.doc.toString();
    const unlook = onLook(() => {
      for (const view of [merge.a, merge.b]) {
        view.dispatch({ effects: dark.reconfigure(darkExtension()) });
        view.requestMeasure();
      }
    });
    return () => {
      unlook();
      // The tab hides while both sides show: what was edited here stays.
      if (doc.comparing && doc.conflict) buffer.applyText(merge.b.state.doc.toString());
      doc.compared = null;
      merge.destroy();
    };
  });
</script>

<div class="grid h-full min-h-0 grid-rows-[auto_1fr]" data-compare-view>
  <div class="grid grid-cols-2 border-b border-line text-label text-muted">
    <span class="truncate px-[18px] py-1.5">{t('file.compare.disk')}</span>
    <span class="truncate border-l border-line px-[18px] py-1.5">{t('file.compare.mine')}</span>
  </div>
  <div bind:this={host} class="min-h-0 overflow-auto [&_.cm-mergeView]:h-full"></div>
</div>
