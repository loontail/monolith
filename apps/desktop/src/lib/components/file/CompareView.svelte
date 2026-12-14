<script lang="ts">
  // Compare: the disk on the left, read-only, and the text on the right, to
  // edit, side by side with `@codemirror/merge`. The arrows take a piece from the disk. Back and Keep
  // mine put the right side into the text as one undoable edit; nothing is written before Keep mine.
  // The edge between the sides moves; the window keeps the disk's share.
  import { MergeView } from '@codemirror/merge';
  import { Compartment, EditorState } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { onMount } from 'svelte';
  import { CutText, ResizeHandle } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import { onLook } from '@monolith/design-system/theme';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { gap } from '$lib/workspace/editor/gutters';
  import { pageNonce } from '$lib/workspace/editor/setup';
  import { codeColours, compareTheme, darkExtension, textTheme } from '$lib/workspace/editor/theme';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  let { buffer, doc }: { buffer: Buffer; doc: FileDoc } = $props();

  const t = i18n.t;
  let host: HTMLDivElement | undefined = $state();

  const SPLIT = PANES.compareSplit;
  let across = $state(0);
  /** The disk's share, per mille, and where its side ends, px. */
  let share = $derived(layout.paneWidth('compareSplit') ?? SPLIT.default);
  const px = (mille: number) => Math.round((across * mille) / 1000);
  const mille = (at: number) => (across > 0 ? Math.round((at / across) * 1000) : SPLIT.default);
  function keep(at: number) {
    const next = mille(at);
    layout.setPaneWidth('compareSplit', next === SPLIT.default ? null : next);
  }

  onMount(() => {
    if (!host || !buffer.pending) return;
    const nonce = pageNonce();
    const dark = new Compartment();
    // The editor's text style: its language and colours where it has them (not in the plain band).
    const colours = buffer.band === 'full' ? codeColours : [];
    const common = [
      lineNumbers(),
      gap(),
      buffer.c.language.get(buffer.state) ?? [],
      colours,
      dark.of(darkExtension()),
      textTheme,
      compareTheme,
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

<div
  class="relative grid h-full min-h-0 grid-rows-[auto_1fr]"
  style="--compare-a: {share / 10}%"
  bind:clientWidth={across}
  data-compare-view
>
  <!-- Its words start 16 px in, as the file's name does in the header over it. -->
  <div
    class="grid border-b border-line text-label text-muted"
    style:grid-template-columns="calc({share / 10}% - 0.8em) minmax(0, 1fr)"
  >
    <CutText text={t('file.compare.disk')} class="px-4 py-1.5" />
    <CutText text={t('file.compare.mine')} class="border-l border-line px-4 py-1.5" />
  </div>
  <div bind:this={host} class="min-h-0 overflow-auto [&_.cm-mergeView]:h-full"></div>
  {#if across > 0}
    <!-- On the disk's edge, clear of the arrows between the sides. -->
    <ResizeHandle
      axis="x"
      class="absolute inset-y-0 -translate-x-1/2"
      style="left: calc({share / 10}% - 0.8em)"
      label={t('file.compare.width')}
      value={px(share)}
      min={px(SPLIT.min)}
      max={px(SPLIT.max)}
      default={px(SPLIT.default)}
      onchange={(at) => layout.setPaneWidth('compareSplit', mille(at), false)}
      onend={keep}
      onreset={() => layout.setPaneWidth('compareSplit', null)}
      data-compare-edge
    />
  {/if}
</div>

<style>
  /* The disk's side takes its share; the arrows between them their own 1.6em. */
  [data-compare-view] :global(.cm-mergeViewEditor:first-child) {
    flex: 0 0 calc(var(--compare-a, 50%) - 0.8em);
  }
  /* The two editors scroll with their rows, so they are clear: the tab's ground shows through them,
     the arrows between them and the room under their last lines alike. A ground of their own (the
     glass frost an editor paints elsewhere, placed for an editor that stands still) would end under
     their last line and stand apart from the arrows' strip. */
  [data-compare-view] :global(.cm-mergeView .cm-editor) {
    background: none !important;
  }
</style>
