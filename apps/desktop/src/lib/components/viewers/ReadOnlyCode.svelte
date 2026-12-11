<script lang="ts">
  // A text shown as the editor shows a file, read-only: line numbers, the language's colours,
  // folds, find, and under it a line with what it is (Read-only, its indentation, encoding, line
  // breaks and language). For what is not a file of its own: an entry inside an archive. Nothing is
  // saved; there is no buffer behind it.
  import { CutText } from '@monolith/design-system';
  import { defaultKeymap } from '@codemirror/commands';
  import { EditorState, StateEffect } from '@codemirror/state';
  import { drawSelection, EditorView, highlightSpecialChars, keymap } from '@codemirror/view';
  import { onMount } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { find } from '$lib/workspace/editor/find';
  import { numbers } from '$lib/workspace/editor/gutters';
  import { languageFor, loadLanguage } from '$lib/workspace/editor/languages';
  import {
    bandExtension,
    bandFor,
    indentExtension,
    longestLine,
    pageNonce,
    readOnlyExtension,
  } from '$lib/workspace/editor/setup';
  import { darkExtension, editorTheme, textTheme } from '$lib/workspace/editor/theme';
  import { detectIndent } from '$lib/workspace/indent';

  interface Props {
    text: string;
    /** The file's name: its language. */
    name: string;
    encoding: string;
  }

  let { text, name, encoding }: Props = $props();
  const t = i18n.t;

  let host: HTMLDivElement | undefined = $state();
  let language = $state<string | null>(null);
  let indent = $derived(detectIndent(text));
  let breaks = $derived(text.includes('\r\n') ? 'CRLF' : text.includes('\n') ? 'LF' : null);

  onMount(() => {
    if (!host) return;
    const band = bandFor(text.length, longestLine(text));
    const nonce = pageNonce();
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: text,
        extensions: [
          nonce ? EditorView.cspNonce.of(nonce) : [],
          EditorView.contentAttributes.of({ 'aria-label': name, tabindex: '0' }),
          numbers(),
          highlightSpecialChars(),
          drawSelection(),
          bandExtension(band),
          readOnlyExtension(true),
          indentExtension(detectIndent(text)),
          find(),
          keymap.of(defaultKeymap),
          darkExtension(),
          textTheme,
          editorTheme,
        ],
      }),
    });
    const newline = text.indexOf('\n');
    const desc = languageFor(name, newline < 0 ? text : text.slice(0, newline));
    language = desc?.name ?? null;
    let alive = true;
    // The language's colours, once they are there.
    if (desc && band === 'full')
      void loadLanguage(desc).then((support) => {
        if (support && alive) view.dispatch({ effects: StateEffect.appendConfig.of(support) });
      });
    return () => {
      alive = false;
      view.destroy();
    };
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-read-only-code>
  <div bind:this={host} class="min-h-0 flex-1 overflow-hidden" data-code-editor></div>
  <div class="flex h-7 shrink-0 items-center gap-4 border-t border-line px-4 text-label text-muted">
    <CutText text={t('preview.archive.readOnlyText')} class="flex-1" />
    <span>{indent.tabs ? t('preview.archive.tabs') : t('preview.archive.spaces', { n: indent.size })}</span>
    <span>{encoding}</span>
    {#if breaks}<span>{breaks}</span>{/if}
    {#if language}<span>{language}</span>{/if}
  </div>
</div>
