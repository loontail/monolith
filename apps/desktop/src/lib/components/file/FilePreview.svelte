<script lang="ts">
  // A file in the viewer its kind wants: pictures and SVG (as <img>, never
  // inline), video and audio, Markdown, trees, tables, documents, books, archives, fonts and bytes
  // parsed in Rust, and PDF, static HTML and 3D models in viewer frames. The file is asked for each
  // time the tab comes on screen and whenever it changes on disk while it is there; a new version
  // reaches the viewer, which shows it again and keeps its place where it can. Every viewer is a
  // chunk of its own; what it knows of the file goes to the file popover. What cannot be shown says
  // why and offers Show in Explorer.
  import { untrack } from 'svelte';
  import { EmptyState, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { files } from '$lib/workspace/files';
  import { hasTree, viewerOf, type ViewerKind } from '$lib/workspace/preview';
  import CannotShow from '../viewers/CannotShow.svelte';
  import { VIEWERS, type ViewerModule } from '../viewers/types';
  import type { FileBodyProps } from './FileTab.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  /** What reading its facts came to; the file itself is `doc.stat`. */
  let status = $state<'loading' | 'ok' | 'failed' | 'gone' | 'refused'>('loading');
  let late = $state(false);
  /** Answers of an earlier question say nothing any more. */
  let asked = 0;

  async function look(): Promise<void> {
    const turn = ++asked;
    const root = await files.place(doc);
    if (turn !== asked) return;
    if (!root) {
      status = 'gone';
      return;
    }
    try {
      const r = await workspace.fsStat(root.id, [doc.target.path]);
      if (turn !== asked) return;
      const item = r.status === 'ok' ? r.data[0] : null;
      if (item?.stat && !item.stat.isDir) {
        // The same version is no reason to read the file again.
        const was = doc.stat;
        if (!was || was.version.tag !== item.stat.version.tag || was.size !== item.stat.size)
          doc.stat = item.stat;
        status = 'ok';
        return;
      }
      const code = item?.error ?? (r.status === 'ok' ? null : r.error.code);
      status = item?.stat || code === 'denied' ? 'refused' : code === 'notFound' ? 'gone' : 'failed';
    } catch {
      if (turn === asked) status = 'failed';
    }
  }

  $effect(() => {
    void doc.touched;
    if (visible) untrack(() => void look());
  });

  $effect(() => {
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  let viewer = $derived.by((): ViewerKind | null => {
    if (status !== 'ok' || !doc.stat) return null;
    const { stat, name } = doc;
    // Text that turned out to be bytes is of no format a viewer reads.
    return viewerOf(name, stat) ?? (hasTree(name, stat.size) ? 'tree' : 'external');
  });

  // Another viewer knows other things, and has no control in the header yet.
  $effect(() => {
    void viewer;
    untrack(() => {
      doc.facts = [];
      doc.header = null;
    });
  });

  let module = $state.raw<{ kind: ViewerKind; module: ViewerModule } | null>(null);
  let failedChunk = $state(false);
  let attempt = $state(0);
  $effect(() => {
    const kind = viewer;
    void attempt;
    if (!kind) return;
    let alive = true;
    failedChunk = false;
    VIEWERS[kind]()
      .then((m) => {
        if (alive) module = { kind, module: m };
      })
      .catch(() => {
        if (alive) failedChunk = true;
      });
    return () => {
      alive = false;
    };
  });

  let again = $derived({ label: t('file.do.retry'), onclick: () => void look() });
  let reload = $derived({ label: t('file.do.retry'), onclick: () => (attempt += 1) });
  // Through the close guard: edits made in Edit are not lost with the tab.
  let away = $derived([{ label: t('file.do.closeTab'), onclick: () => layout.close(tab.id) }]);
</script>

<div class="flex min-h-0 flex-1 flex-col" data-file-preview={viewer ?? status}>
  {#if status === 'failed'}
    <CannotShow
      root={doc.root}
      path={doc.target.path}
      stat={doc.stat}
      text={t('file.state.failed')}
      failed
      action={again}
    />
  {:else if status === 'gone'}
    <EmptyState scale="page" text={t('file.state.gone')} actions={away} />
  {:else if status === 'refused'}
    <!-- The guard keeps it out, and Show in Explorer goes through the guard too. -->
    <EmptyState scale="page" text={t('file.state.refused')} actions={away} />
  {:else if failedChunk}
    <!-- The view's own code did not load: Try again is what helps. -->
    <CannotShow
      root={doc.root}
      path={doc.target.path}
      stat={doc.stat}
      text={t('file.state.viewFailed')}
      failed
      action={reload}
    />
  {:else if module && viewer === module.kind && doc.root && doc.stat && tab.target}
    {@const Viewer = module.module.default}
    {#key viewer}
      <div class="relative min-h-0 flex-1">
        <Viewer
          root={doc.root}
          target={tab.target}
          stat={doc.stat}
          {viewer}
          {visible}
          line={tab.reveal?.line ?? null}
          onfacts={(facts) => (doc.facts = facts)}
          onheader={(part) => (doc.header = part)}
        />
      </div>
    {/key}
  {:else if late}
    <LoadingState scale="page" text={t('file.state.opening')} />
  {/if}
</div>
