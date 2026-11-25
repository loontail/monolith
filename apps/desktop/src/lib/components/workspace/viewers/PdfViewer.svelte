<script lang="ts">
  // PDF (W4-01; ide-program §2.6): pdf.js in a viewer frame from the viewer origin, which has
  // no IPC (ADR 0022). This side reads the file through the guard and transfers the bytes;
  // above 64 MiB the frame gets a capability URL for this one file and reads it in parts.
  // The toolbar is ours (page, zoom, rotate, thumbnails, find); it sends commands, and shows
  // only the numbers and states the frame reports, never its strings.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import Minus from '@lucide/svelte/icons/minus';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import Plus from '@lucide/svelte/icons/plus';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import Search from '@lucide/svelte/icons/search';
  import { onDestroy } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { readWhole, viewerStatus } from '$lib/viewers/files';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { appTheme, lastView, type Lease } from '$lib/viewers/frames.svelte';
  import {
    NAME_MAX,
    TRANSFER_MAX,
    type Command,
    type FindResult,
    type FromFrame,
  } from '$lib/viewers/protocol';
  import { workspace } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import { targetId } from '$lib/layout/strip';
  import ViewerFrame from '../ViewerFrame.svelte';
  import type { ViewerProps } from './types';

  let {
    root,
    target,
    stat,
    owner: tab,
  }: ViewerProps & {
    /** The tab, when the PDF is not the tab's own file (a converted office file, W5-05). */
    owner?: string;
  } = $props();
  const t = i18n.t;

  let owner = $derived(tab ?? targetId('preview', target));
  let key = $derived(`${root.id}|${target.path}|${stat.version.tag}`);
  let available = $state<ViewerStatus | null>(null);
  let view = $state({ page: 0, pages: 0, percent: 100, scale: 'auto', thumbs: false });
  let find = $state<{ result: FindResult; current: number; total: number } | null>(null);
  let query = $state('');
  let password = $state('');
  let pageInput = $state('');
  let findInput = $state<HTMLInputElement | null>(null);
  let streamed = $derived(stat.size > TRANSFER_MAX);

  const frame = new FrameDocument({
    key: () => key,
    on: onmessage,
    async open(l, doc, current) {
      find = null;
      revoke(l);
      const base = {
        v: 1,
        type: 'open',
        doc,
        name: (target.path.split('/').pop() ?? '').slice(0, NAME_MAX),
        size: stat.size,
        theme: appTheme(),
        state: lastView(owner),
      } as const;
      if (stat.size <= TRANSFER_MAX) {
        const r = await readWhole(root, target.path, stat.size, TRANSFER_MAX);
        if (!r.ok) return r;
        return { ok: true, message: { ...base, data: r.data, url: null }, transfer: [r.data] };
      }
      const r = await workspace.fsCapabilityUrl(root.id, target.path);
      if (r.status !== 'ok') return { ok: false, error: 'unreadable' };
      if (!current()) {
        void workspace.fsCapabilityRevoke(r.data).catch(() => {});
        return { ok: false, error: 'unreadable' };
      }
      l.capability = r.data;
      return { ok: true, message: { ...base, data: null, url: r.data }, transfer: [] };
    },
  });
  let status = $derived(frame.status);
  let error = $derived(frame.error);

  void viewerStatus().then((s) => (available = s));

  const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

  /** Ends the capability a frame's document reads from. */
  function revoke(l: Lease): void {
    if (l.capability) void workspace.fsCapabilityRevoke(l.capability).catch(() => {});
    l.capability = null;
  }

  function onlease(l: Lease): void {
    // The file's capability ends with its tab (the frame may still read parts while hidden).
    l.onRelease = () => revoke(l);
    frame.attach(l);
  }

  function onmessage(m: FromFrame): void {
    switch (m.type) {
      case 'view':
        view = { page: m.page, pages: m.pages, percent: m.percent, scale: m.scale, thumbs: m.thumbs };
        pageInput = String(m.page);
        return;
      case 'find':
        find = { result: m.result, current: m.current, total: m.total };
        return;
      case 'link':
        // The link dialog shows the address; nothing opens without the user's click there.
        if (!links.pending) links.request(m.url);
        return;
      case 'shortcut':
        if (m.key === 'find') focusFind();
        else if (m.key === 'escape') clearFind();
        return;
      default:
        return;
    }
  }

  function focusFind(): void {
    findInput?.focus();
    findInput?.select();
  }

  function clearFind(): void {
    query = '';
    closeFind();
  }

  function send(command: Command): void {
    const l = frame.lease;
    if (l && status === 'shown') frame.post({ v: 1, type: 'command', doc: l.doc, command });
  }

  function goTo(): void {
    const n = Number.parseInt(pageInput, 10);
    if (Number.isFinite(n) && n >= 1 && n <= view.pages) send({ name: 'page', page: n });
    else pageInput = String(view.page);
  }

  function runFind(previous: boolean, again: boolean): void {
    if (!query) {
      closeFind();
      return;
    }
    send({ name: 'find', query, previous, again });
  }

  function closeFind(): void {
    find = null;
    send({ name: 'findClose' });
  }

  function unlock(e: SubmitEvent): void {
    e.preventDefault();
    const l = frame.lease;
    if (l) frame.post({ v: 1, type: 'password', doc: l.doc, password });
    password = '';
  }

  function onkeydown(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      focusFind();
    }
  }

  onDestroy(() => frame.destroy());
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex h-full min-h-0 flex-col" data-pdf-viewer={status} {onkeydown}>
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
    <div
      class="flex h-8 shrink-0 items-center gap-1 border-b border-line px-2 text-caption text-muted tabular-nums"
      role="toolbar"
      aria-label="PDF"
    >
      <button
        type="button"
        class={cn(
          'grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg',
          view.thumbs && 'text-fg',
        )}
        aria-label={t('frame.pdf.thumbs')}
        title={t('frame.pdf.thumbs')}
        aria-pressed={view.thumbs}
        disabled={status !== 'shown'}
        onclick={() => send({ name: 'thumbs', show: !view.thumbs })}
        data-pdf-thumbs
      >
        <PanelLeft class="size-3.5" />
      </button>
      <span class="mx-1 h-4 w-px bg-line"></span>
      <button
        type="button"
        class="grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg disabled:opacity-40"
        aria-label={t('frame.pdf.previous')}
        disabled={status !== 'shown' || view.page <= 1}
        onclick={() => send({ name: 'page', page: view.page - 1 })}
      >
        <ChevronLeft class="size-3.5" />
      </button>
      <input
        class="h-6 w-10 rounded-xs border border-line-strong bg-transparent px-1 text-center text-caption text-fg outline-none focus:border-fg"
        aria-label={t('frame.pdf.pageNumber')}
        bind:value={pageInput}
        disabled={status !== 'shown'}
        onkeydown={(e) => e.key === 'Enter' && goTo()}
        onblur={goTo}
        data-pdf-page
      />
      <span class="text-faint">{t('frame.pdf.of', { pages: view.pages })}</span>
      <button
        type="button"
        class="grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg disabled:opacity-40"
        aria-label={t('frame.pdf.next')}
        disabled={status !== 'shown' || view.page >= view.pages}
        onclick={() => send({ name: 'page', page: view.page + 1 })}
      >
        <ChevronRight class="size-3.5" />
      </button>
      <span class="mx-1 h-4 w-px bg-line"></span>
      <button
        type="button"
        class="grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg"
        aria-label={t('frame.pdf.zoomOut')}
        disabled={status !== 'shown'}
        onclick={() => send({ name: 'zoom', to: 'out' })}
      >
        <Minus class="size-3.5" />
      </button>
      <select
        class="h-6 rounded-xs border border-line-strong surface-ground px-1 text-caption text-fg outline-none focus:border-fg"
        aria-label={t('frame.pdf.zoom')}
        disabled={status !== 'shown'}
        value={ZOOMS.includes(Number(view.scale))
          ? view.scale
          : view.scale === 'page-width' || view.scale === 'page-fit' || view.scale === 'auto'
            ? view.scale
            : 'custom'}
        onchange={(e) => {
          const v = e.currentTarget.value;
          send({ name: 'zoom', to: v === 'page-width' || v === 'page-fit' || v === 'auto' ? v : Number(v) });
        }}
        data-pdf-zoom
      >
        <option value="auto">{t('frame.pdf.zoomAuto')}</option>
        <option value="page-width">{t('frame.pdf.zoomWidth')}</option>
        <option value="page-fit">{t('frame.pdf.zoomFit')}</option>
        {#each ZOOMS as z (z)}
          <option value={String(z)}>{Math.round(z * 100)}%</option>
        {/each}
        <option value="custom" disabled hidden>{view.percent}%</option>
      </select>
      <button
        type="button"
        class="grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg"
        aria-label={t('frame.pdf.zoomIn')}
        disabled={status !== 'shown'}
        onclick={() => send({ name: 'zoom', to: 'in' })}
      >
        <Plus class="size-3.5" />
      </button>
      <span class="w-10 text-right text-faint">{view.percent}%</span>
      <button
        type="button"
        class="grid size-6 place-items-center rounded-xs hover:bg-hover hover:text-fg"
        aria-label={t('frame.pdf.rotate')}
        title={t('frame.pdf.rotate')}
        disabled={status !== 'shown'}
        onclick={() => send({ name: 'rotate' })}
      >
        <RotateCw class="size-3.5" />
      </button>
      <span class="flex-1"></span>
      <div class="flex items-center gap-1 rounded-xs border border-line-strong px-1.5 focus-within:border-fg">
        <Search class="size-3.5 text-faint" />
        <input
          bind:this={findInput}
          class="h-6 w-44 bg-transparent text-caption text-fg outline-none placeholder:text-faint"
          placeholder={t('frame.pdf.find')}
          aria-label={t('frame.pdf.find')}
          bind:value={query}
          disabled={status !== 'shown'}
          oninput={() => runFind(false, false)}
          onkeydown={(e) => {
            if (e.key === 'Enter') runFind(e.shiftKey, true);
            else if (e.key === 'Escape') clearFind();
          }}
          data-pdf-find
        />
        {#if find && query}
          <span class="shrink-0 text-caption text-faint" data-pdf-find-count>
            {find.total > 0
              ? t('frame.pdf.matches', { current: find.current, total: find.total })
              : find.result === 'pending'
                ? '…'
                : t('frame.pdf.noMatch')}
          </span>
        {/if}
        <button
          type="button"
          class="grid size-5 place-items-center rounded-xs hover:bg-hover hover:text-fg"
          aria-label={t('frame.pdf.findPrevious')}
          disabled={!query}
          onclick={() => runFind(true, true)}
        >
          <ChevronUp class="size-3.5" />
        </button>
        <button
          type="button"
          class="grid size-5 place-items-center rounded-xs hover:bg-hover hover:text-fg"
          aria-label={t('frame.pdf.findNext')}
          disabled={!query}
          onclick={() => runFind(false, true)}
        >
          <ChevronDown class="size-3.5" />
        </button>
      </div>
    </div>
    <div class="relative min-h-0 flex-1 surface-card">
      {#if available}
        <ViewerFrame page="pdf" {owner} onmessage={(m) => frame.message(m)} {onlease} />
      {/if}
      {#if status === 'needPassword' || status === 'wrongPassword'}
        <form
          class="absolute inset-x-0 top-6 z-sticky mx-auto flex w-80 flex-col gap-2 rounded-md border border-line surface-ground p-4"
          onsubmit={unlock}
          data-pdf-password
        >
          <p class="text-base text-fg">
            {status === 'wrongPassword' ? t('frame.pdf.wrongPassword') : t('frame.pdf.password')}
          </p>
          <input
            type="password"
            class="h-7 rounded-xs border border-line-strong bg-transparent px-2 text-base text-fg outline-none focus:border-fg"
            aria-label={t('frame.pdf.passwordLabel')}
            autocomplete="off"
            bind:value={password}
          />
          <button
            type="submit"
            class="self-end rounded-sm bg-primary px-3 py-1 text-label text-on-primary transition-colors hover:bg-primary-hover active:bg-primary-hover"
          >
            {t('frame.pdf.unlock')}
          </button>
        </form>
      {/if}
      {#if status === 'loading' || status === 'failed'}
        <div
          class="pointer-events-none absolute inset-0 z-sticky grid place-items-center surface-card"
          role="status"
        >
          <p class="text-base text-muted">
            {status === 'loading' ? t('frame.loading') : t(`frame.error.${error ?? 'render'}`)}
          </p>
        </div>
      {/if}
    </div>
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 border-t border-line px-3 text-caption text-faint tabular-nums"
    >
      {#if streamed}<span>{t('frame.pdf.streamed')}</span><span>·</span>{/if}
      <span class="flex-1"></span>
      <span>{formatBytes(stat.size)}</span>
      <span>·</span>
      <span>PDF</span>
    </footer>
  {/if}
</div>
