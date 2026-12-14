<script lang="ts">
  // The editor view of one buffer. The buffer owns the state; this component only hosts a CodeMirror
  // view for it while the tab is on screen, and hands the state (and its scroll position) back when
  // the tab hides. Extensions come from the buffer's setup and the EDITOR_EXTENSIONS registry
  // (lib/workspace/editor/setup.ts): other areas add a line there, never here.
  //
  // It takes the focus only when the user went to the text (editorFocus): a result or a row of the
  // tree that opens a file keeps its own. Of a view switched to (Handover), it takes it once the view
  // is on screen; of the one that gives way, never.
  //
  // CSP: CodeMirror's styles must apply under Tauri's CSP. The setup passes the
  // page's style nonce when Tauri set one; this view also checks that its scroller computes
  // `overflow-x: auto` and marks itself when it does not (`data-csp-styles="broken"`, which
  // ui-snapshot reports).
  import { EditorView } from '@codemirror/view';
  import { onMount } from 'svelte';
  import { handoverPlace } from '@monolith/design-system';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';

  interface Props {
    buffer: Buffer;
    tabId: string;
    visible: boolean;
    onattach?: () => void;
  }

  let { buffer, tabId, visible, onattach }: Props = $props();

  let host: HTMLDivElement | undefined = $state();
  let view: EditorView | undefined = $state.raw();
  let styles = $state<'ok' | 'broken' | 'unknown'>('unknown');
  const here = handoverPlace();

  onMount(() => {
    if (!host) return;
    const editor = new EditorView({
      state: buffer.state,
      parent: host,
      dispatchTransactions: (trs, v) => {
        v.update(trs);
        buffer.afterUpdate(trs);
      },
    });
    buffer.attach(editor);
    styles = getComputedStyle(editor.scrollDOM).overflowX === 'auto' ? 'ok' : 'broken';
    if (styles === 'broken') console.warn('editor styles did not apply (CSP)');
    const blur = () => buffer.store.autosave.flush(buffer.doc);
    editor.contentDOM.addEventListener('blur', blur);
    view = editor;
    onattach?.();
    return () => {
      editor.contentDOM.removeEventListener('blur', blur);
      // The tab hides: that is a focus change too.
      blur();
      buffer.detach();
      editor.destroy();
    };
  });

  $effect(() => {
    if (view && visible && here.state === 'shown' && editorFocus.take(tabId)) view.focus();
  });
</script>

<div bind:this={host} class="h-full min-h-0 overflow-hidden" data-code-editor data-csp-styles={styles}></div>
