<script lang="ts">
  // Compare (W3-14's conflict banner): the disk on the left, read-only, and the buffer on
  // the right, editable, side by side with `@codemirror/merge`. The arrows take a chunk from
  // the disk into the buffer. Back to the editor (or Keep mine) puts the right side into
  // the buffer as one undoable edit (EditorPane); nothing is written until Keep mine.
  import { EditorState } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { MergeView } from '@codemirror/merge';
  import { onMount } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { pageNonce } from '$lib/workspace/editor/setup';

  let { buffer, register }: { buffer: Buffer; register: (current: (() => string) | null) => void } = $props();

  const t = i18n.t;
  let host: HTMLDivElement | undefined = $state();
  let merge: MergeView | null = null;

  const theme = EditorView.theme({
    '&': { color: 'var(--body)', backgroundColor: 'var(--background)', fontSize: '12.5px' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px' },
    '.cm-gutters': { backgroundColor: 'var(--background)', color: 'var(--faint)', border: 'none' },
    '.cm-changedLine': { backgroundColor: 'var(--editor-line)' },
    '&.cm-merge-a .cm-changedText': { backgroundColor: 'rgb(240 68 56 / 22%)' },
    '&.cm-merge-b .cm-changedText': { backgroundColor: 'rgb(63 185 80 / 22%)' },
    '.cm-collapsedLines': {
      background: 'var(--hover)',
      color: 'var(--muted-foreground)',
      fontFamily: 'var(--font-sans)',
      fontSize: '11.5px',
    },
  });

  onMount(() => {
    if (!host || !buffer.pending) return;
    const nonce = pageNonce();
    const common = [lineNumbers(), theme, nonce ? EditorView.cspNonce.of(nonce) : []];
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
    return () => {
      register(null);
      merge?.destroy();
      merge = null;
    };
  });
</script>

<div class="grid h-full min-h-0 grid-rows-[auto_1fr]" data-compare-view>
  <div class="grid grid-cols-2 border-b border-border text-[11.5px] text-faint">
    <span class="px-4 py-1">{t('editor.compareDisk')}</span>
    <span class="border-l border-border px-4 py-1">{t('editor.compareMine')}</span>
  </div>
  <div bind:this={host} class="min-h-0 overflow-auto [&_.cm-mergeView]:h-full"></div>
</div>
