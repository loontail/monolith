<script lang="ts">
  // Two texts side by side, both read-only, marked as Compare marks them (`@codemirror/merge`): the
  // left side is what goes, the right what comes, runs that did not change folded. For what is
  // compared before a question is answered: an archive's file and the file of the same name on
  // disk. Nothing here is a buffer; nothing is saved.
  import { syntaxHighlighting } from '@codemirror/language';
  import { MergeView } from '@codemirror/merge';
  import { Compartment, EditorState, StateEffect } from '@codemirror/state';
  import { EditorView, lineNumbers } from '@codemirror/view';
  import { onMount } from 'svelte';
  import { onLook } from '$lib/theme.svelte';
  import { gap } from '$lib/workspace/editor/gutters';
  import { languageFor, loadLanguage } from '$lib/workspace/editor/languages';
  import { bandFor, longestLine, pageNonce } from '$lib/workspace/editor/setup';
  import { appHighlight, compareTheme, darkExtension, textTheme } from '$lib/workspace/editor/theme';

  interface Props {
    a: string;
    b: string;
    /** What each side is, over it and to the keys. */
    aLabel: string;
    bLabel: string;
    /** The file's name: its language. */
    name: string;
  }

  let { a, b, aLabel, bLabel, name }: Props = $props();

  let host: HTMLDivElement | undefined = $state();

  // Neither side has a caret: the keys find each by the ring `focus-inset` draws.
  const ring = EditorView.theme({
    ':root[data-keys] &.cm-merge-b .cm-content:focus-visible': {
      outline: '1px solid var(--focus)',
      outlineOffset: '-2px',
    },
  });

  onMount(() => {
    if (!host) return;
    const nonce = pageNonce();
    const dark = new Compartment();
    const band = bandFor(Math.max(a.length, b.length), Math.max(longestLine(a), longestLine(b)));
    const common = [
      lineNumbers(),
      gap(),
      band === 'full' ? syntaxHighlighting(appHighlight) : [],
      dark.of(darkExtension()),
      textTheme,
      compareTheme,
      ring,
      nonce ? EditorView.cspNonce.of(nonce) : [],
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
    ];
    const named = (label: string) => EditorView.contentAttributes.of({ 'aria-label': label, tabindex: '0' });
    const merge = new MergeView({
      a: { doc: a, extensions: [...common, named(aLabel)] },
      b: { doc: b, extensions: [...common, named(bLabel)] },
      parent: host,
      highlightChanges: true,
      gutter: false,
      collapseUnchanged: { margin: 3, minSize: 8 },
      diffConfig: { scanLimit: 500, timeout: 100 },
    });
    let alive = true;
    // The language's colours, once they are there.
    const newline = b.indexOf('\n');
    const desc = languageFor(name, newline < 0 ? b : b.slice(0, newline));
    if (desc && band === 'full')
      void loadLanguage(desc).then((support) => {
        if (!support || !alive) return;
        for (const view of [merge.a, merge.b])
          view.dispatch({ effects: StateEffect.appendConfig.of(support) });
      });
    const unlook = onLook(() => {
      for (const view of [merge.a, merge.b]) {
        view.dispatch({ effects: dark.reconfigure(darkExtension()) });
        view.requestMeasure();
      }
    });
    return () => {
      alive = false;
      unlook();
      merge.destroy();
    };
  });
</script>

<div class="grid h-full min-h-0 grid-rows-[auto_1fr]" data-text-compare>
  <div class="grid grid-cols-2 border-b border-line text-label text-muted">
    <span class="truncate px-[18px] py-1.5">{aLabel}</span>
    <span class="truncate border-l border-line px-[18px] py-1.5">{bLabel}</span>
  </div>
  <div bind:this={host} class="min-h-0 overflow-auto [&_.cm-mergeView]:h-full"></div>
</div>
