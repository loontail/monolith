<script lang="ts">
  // Static HTML (W4-01; ide-program §2.2): the page shows in a viewer frame, inside a nested
  // frame sandboxed without scripts, forms, popups or navigation (ADR 0022). Scripts, event
  // handlers, frames, plugins, refreshes and remote addresses are removed first, and the
  // policy blocks every connection, so the page runs nothing and loads nothing from the
  // network. Its relative images, style sheets and fonts come from the same root: the frame
  // names them, and this side reads them through the guard. "Open in browser" (with scripts)
  // is the browser pane's, W4-08b.
  import { onDestroy } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { readResource, readWhole, viewerStatus } from '$lib/viewers/files';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { appTheme } from '$lib/viewers/frames.svelte';
  import {
    HTML_MAX,
    NAME_MAX,
    RESOURCE_COUNT_MAX,
    TRANSFER_MAX,
    type FromFrame,
  } from '$lib/viewers/protocol';
  import { openWith } from '$lib/workspace/external';
  import ViewerFrame from '../ViewerFrame.svelte';
  import type { ViewerProps } from './types';

  let { root, target, stat }: ViewerProps = $props();
  const t = i18n.t;

  let owner = $derived(targetId('preview', target));
  let key = $derived(`${root.id}|${target.path}|${stat.version.tag}`);
  let available = $state<ViewerStatus | null>(null);
  let info = $state<{ loaded: number; blocked: number; removed: number } | null>(null);
  /** Resources asked for and bytes sent, per document. */
  let asked = { doc: 0, count: 0, bytes: 0 };

  void viewerStatus().then((s) => (available = s));

  const frame = new FrameDocument({
    key: () => key,
    on: onmessage,
    async open(_lease, doc) {
      asked = { doc, count: 0, bytes: 0 };
      info = null;
      const r = await readWhole(root, target.path, stat.size, HTML_MAX);
      if (!r.ok) return r;
      const message = {
        v: 1,
        type: 'open',
        doc,
        name: (target.path.split('/').pop() ?? '').slice(0, NAME_MAX),
        size: stat.size,
        theme: appTheme(),
        state: null,
        data: r.data,
        url: null,
      } as const;
      return { ok: true, message, transfer: [r.data] };
    },
  });
  let status = $derived(frame.status);
  let error = $derived(frame.error);

  /** Answers a resource request: a file of the same root, within this document's budget. */
  async function resource(doc: number, req: number, path: string): Promise<void> {
    const reply = (mime: string, data: ArrayBuffer | null) => {
      if (frame.lease?.doc === doc)
        frame.post({ v: 1, type: 'resource', doc, req, mime, data }, data ? [data] : []);
    };
    if (asked.doc !== doc || asked.count >= RESOURCE_COUNT_MAX || asked.bytes >= TRANSFER_MAX) {
      reply('', null);
      return;
    }
    asked.count += 1;
    const got = await readResource(root, target.path, path);
    if (!got || asked.doc !== doc || asked.bytes + got.data.byteLength > TRANSFER_MAX) {
      reply('', null);
      return;
    }
    asked.bytes += got.data.byteLength;
    reply(got.mime, got.data);
  }

  function onmessage(m: FromFrame): void {
    if (m.type === 'info') info = { loaded: m.loaded, blocked: m.blocked, removed: m.removed };
    else if (m.type === 'resource') void resource(m.doc, m.req, m.path);
  }

  onDestroy(() => frame.destroy());
</script>

<div class="flex h-full min-h-0 flex-col" data-html-viewer={status}>
  {#if available && !available.available}
    <div class="grid flex-1 place-items-center p-8" data-viewer-unavailable={available.reason}>
      <div class="flex max-w-md flex-col items-center gap-3 text-center">
        <p class="text-base text-muted">
          {available.reason === 'notBuilt'
            ? t('frame.unavailable.notBuilt')
            : t('frame.unavailable.noHandler')}
        </p>
        <button
          type="button"
          class="rounded-sm bg-primary px-3 py-1 text-label text-on-primary transition-colors hover:bg-primary-hover active:bg-primary-hover"
          onclick={() => void openWith(root, target.path, 'default')}
        >
          {t('paths.menu.defaultApp')}
        </button>
      </div>
    </div>
  {:else}
    <div class="relative min-h-0 flex-1 bg-paper">
      {#if available}
        <ViewerFrame
          page="html"
          {owner}
          onmessage={(m) => frame.message(m)}
          onlease={(l) => frame.attach(l)}
        />
      {/if}
      {#if status === 'loading' || status === 'failed'}
        <div
          class="pointer-events-none absolute inset-0 z-sticky grid place-items-center surface-card"
          role="status"
        >
          <p class="text-base text-muted">
            {status === 'loading'
              ? t('frame.loading')
              : error === 'tooLarge'
                ? t('frame.html.tooLarge')
                : t(`frame.error.${error ?? 'render'}`)}
          </p>
        </div>
      {/if}
    </div>
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 border-t border-line px-3 text-caption text-faint tabular-nums"
      data-html-info
    >
      <span>{t('frame.html.note')}</span>
      {#if info && info.blocked > 0}
        <span>·</span>
        <span class="text-attention" data-html-blocked={info.blocked}>
          {info.blocked === 1 ? t('frame.html.blockedOne') : t('frame.html.blocked', { count: info.blocked })}
        </span>
      {/if}
      {#if info && info.removed > 0}
        <span>·</span>
        <span data-html-removed={info.removed}>{t('frame.html.removed', { count: info.removed })}</span>
      {/if}
      <span class="flex-1"></span>
      <span>{formatBytes(stat.size)}</span>
      <span>·</span>
      <span>HTML</span>
    </footer>
  {/if}
</div>
