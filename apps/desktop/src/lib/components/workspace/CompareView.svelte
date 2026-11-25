<script lang="ts">
  // Compare (W3-14's conflict banner): the disk on the left, read-only, and the buffer on
  // the right, editable, side by side with `@codemirror/merge`. The arrows take a chunk from
  // the disk into the buffer. Back to the editor (or Keep mine) puts the right side into
  // the buffer as one undoable edit (EditorPane); nothing is written until Keep mine.
  import { Compartment, EditorState } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { MergeView } from '@codemirror/merge';
  import { onMount } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { onLook } from '$lib/theme.svelte';
  import { darkExtension, pageNonce } from '$lib/workspace/editor/setup';

  let { buffer, register }: { buffer: Buffer; register: (current: (() => string) | null) => void } = $props();

  const t = i18n.t;
  let host: HTMLDivElement | undefined = $state();
  let merge: MergeView | null = null;

  // The diff's colours (design-system.md 2.3): the disk's side is what goes, the buffer's what
  // comes; the changed words stronger, plain text on both, and the same colours in the gutter.
  const theme = EditorView.theme({
    '&': { color: 'var(--fg)', backgroundColor: 'var(--ground)', fontSize: 'var(--fs-code)' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: 'var(--lh-code)' },
    '.cm-content': { caretColor: 'var(--fg)', fontVariantLigatures: 'none' },
    '.cm-cursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '1.5px' },
    '.cm-content ::selection': { backgroundColor: 'var(--editor-selection)', color: 'currentcolor' },
    '.cm-gutters': { backgroundColor: 'var(--ground)', color: 'var(--fg-faint)', border: 'none' },
    '&.cm-merge-a .cm-changedLine': { backgroundColor: 'var(--diff-del)' },
    '&.cm-merge-b .cm-changedLine': { backgroundColor: 'var(--diff-add)' },
    '&.cm-merge-a .cm-changedText': { background: 'var(--diff-del-strong)' },
    '&.cm-merge-b .cm-changedText': { background: 'var(--diff-add-strong)' },
    '&.cm-merge-a .cm-changedLineGutter': { background: 'var(--error-fill)' },
    '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--ok-fill)' },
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
    const common = [
      lineNumbers(),
      dark.of(darkExtension()),
      theme,
      nonce ? EditorView.cspNonce.of(nonce) : [],
    ];
    merge = new MergeView({
      a: {
        doc: buffer.pending.text,
        extensions: [...common, EditorState.readOnly.of(true), EditorView.editable.of(false)],
      },
      b: { doc: buffer.state.doc, extensions: common },
      parent: host,
      revertControls: 'a-to-b',
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: { margin: 3, minSize: 8 },
      diffConfig: { scanLimit: 500, timeout: 100 },
    });
    register(() => merge?.b.state.doc.toString() ?? buffer.state.doc.toString());
    const unlook = onLook(() => {
      for (const view of merge ? [merge.a, merge.b] : []) {
        view.dispatch({ effects: dark.reconfigure(darkExtension()) });
        view.requestMeasure();
      }
    });
    return () => {
      unlook();
      register(null);
      merge?.destroy();
      merge = null;
    };
  });
</script>

<div class="grid h-full min-h-0 grid-rows-[auto_1fr]" data-compare-view>
  <div class="grid grid-cols-2 border-b border-line text-caption text-faint">
    <span class="px-4 py-1">{t('editor.compareDisk')}</span>
    <span class="border-l border-line px-4 py-1">{t('editor.compareMine')}</span>
  </div>
  <div bind:this={host} class="min-h-0 overflow-auto [&_.cm-mergeView]:h-full"></div>
</div>
