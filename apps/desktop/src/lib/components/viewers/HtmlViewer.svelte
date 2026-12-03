<script lang="ts">
  // Static HTML: where the browser pane is not available, an
  // HTML file's Preview shows here, in a viewer frame, inside a nested frame sandboxed without
  // scripts, forms, popups or navigation. Scripts, event handlers, frames, plugins,
  // refreshes and remote addresses are removed first, and the policy blocks every connection, so the
  // page runs nothing and loads nothing from the network. Its relative images, style sheets and fonts
  // come from the same root: the frame names them, and this side reads them through the guard. What
  // was removed and not loaded goes to the file popover; that scripts and remote content are off is
  // the note. A new version on disk is shown again. A page that cannot be shown offers Show in
  // Explorer (and its text, where it is too large).
  import { onDestroy } from 'svelte';
  import { LoadingState } from '$lib/components/ui';
  import type { ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { readResource, readWhole, viewerStatus } from '$lib/viewers/files';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { appLook } from '$lib/viewers/frames.svelte';
  import {
    HTML_MAX,
    NAME_MAX,
    RESOURCE_COUNT_MAX,
    TRANSFER_MAX,
    type FromFrame,
  } from '$lib/viewers/protocol';
  import { openFile } from '$lib/workspace/open';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';
  import { keepsLine } from '../file/pane';
  import ViewerFrame from './ViewerFrame.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let { root, target, stat, onfacts }: ViewerProps = $props();
  const t = i18n.t;

  let owner = $derived(targetId('file', target));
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
        ...appLook(),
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

  $effect(() => {
    if (!info) return onfacts?.([]);
    onfacts?.([
      { key: 'viewer.fact.scripts', value: t('frame.html.removed', { count: info.removed }) },
      {
        key: 'viewer.fact.remote',
        value:
          info.blocked === 1 ? t('frame.html.blockedOne') : t('frame.html.blocked', { count: info.blocked }),
      },
    ]);
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-html-viewer={status}>
  {#if available && !available.available}
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={available.reason === 'notBuilt'
        ? t('frame.unavailable.notBuilt')
        : t('frame.unavailable.noHandler')}
      data-viewer-unavailable={available.reason}
    />
  {:else}
    <!-- The page scrolls in its frame, where the app cannot see: the head keeps its line. -->
    <div class="relative min-h-0 flex-1 bg-paper" {@attach available ? keepsLine : null}>
      {#if available}
        <ViewerFrame
          page="html"
          {owner}
          onmessage={(m) => frame.message(m)}
          onlease={(l) => frame.attach(l)}
        />
      {/if}
      {#if status === 'loading'}
        <div class="absolute inset-0 z-sticky flex surface-card">
          <LoadingState scale="page" />
        </div>
      {:else if status === 'failed'}
        <div class="absolute inset-0 z-sticky flex surface-card">
          <CannotShow
            {root}
            path={target.path}
            {stat}
            text={error === 'tooLarge' ? t('frame.html.tooLarge') : t(`frame.error.${error ?? 'render'}`)}
            failed
            action={error === 'tooLarge'
              ? {
                  label: t('viewer.do.asText'),
                  onclick: () => openFile(target, null, { mode: 'edit' }),
                }
              : null}
          />
        </div>
      {/if}
    </div>
    <ViewerNote notes={[{ id: 'static', text: t('frame.html.note') }]} />
  {/if}
</div>
