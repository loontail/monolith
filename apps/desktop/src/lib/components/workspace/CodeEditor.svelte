<script lang="ts">
  // The editor view of one buffer (W3-14). The buffer owns the state; this component only
  // hosts a CodeMirror view for it while the tab is on screen, and hands the state (and its
  // scroll position) back when the tab hides. Extensions come from the buffer's setup and
  // the EDITOR_EXTENSIONS registry (lib/workspace/editor/setup.ts): later work packages add
  // a line there, never here.
  //
  // CSP (spike-ide rec 19): CodeMirror's styles must apply under Tauri's CSP. The setup
  // passes the page's style nonce when Tauri set one; this view also checks that its
  // scroller computes `overflow-x: auto` and marks itself when it does not
  // (`data-csp-styles="broken"`, which ui-snapshot reports).
  import { EditorView } from '@codemirror/view';
  import { onMount } from 'svelte';
  import type { Buffer } from '$lib/workspace/editor/buffer';

  let {
    buffer,
    focus = false,
    onattach,
  }: { buffer: Buffer; focus?: boolean; onattach?: () => void } = $props();

  let host: HTMLDivElement | undefined = $state();
  let styles = $state<'ok' | 'broken' | 'unknown'>('unknown');

  onMount(() => {
    if (!host) return;
    const view = new EditorView({
      state: buffer.state,
      parent: host,
      dispatchTransactions: (trs, v) => {
        v.update(trs);
        buffer.afterUpdate(trs);
      },
    });
    buffer.attach(view);
    styles = getComputedStyle(view.scrollDOM).overflowX === 'auto' ? 'ok' : 'broken';
    if (styles === 'broken') console.warn('editor styles did not apply (CSP)');
    const blur = () => buffer.store.autosave.flush(buffer.doc);
    view.contentDOM.addEventListener('blur', blur);
    // A file opened from the tree by a single click (a preview) leaves the focus there.
    if (focus && !document.activeElement?.closest('[data-file-tree]')) view.focus();
    onattach?.();
    return () => {
      view.contentDOM.removeEventListener('blur', blur);
      // The tab hides: that is a focus change too (L11).
      blur();
      buffer.detach();
      view.destroy();
    };
  });
</script>

<div bind:this={host} class="h-full min-h-0 overflow-hidden" data-code-editor data-csp-styles={styles}></div>
