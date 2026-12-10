<script lang="ts">
  // PDF: pdf.js in a viewer frame from the viewer origin, which has no
  // IPC. This side reads the file through the guard and transfers the bytes; above 64 MiB
  // the frame gets a capability URL for this one file and reads it in parts. The bar is ours (pages
  // list, page, zoom, rotate, find); it sends commands, and shows only the numbers and states the
  // frame reports, never its strings. The page count goes to the file popover. A new version on disk
  // opens again at the page the tab was on. One that cannot be shown offers Show in Explorer.
  import { onDestroy } from 'svelte';
  import { Button, IconButton, Input, LoadingState, Menu } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, Minus, PanelLeft, Plus, RotateCw, Search } from '$lib/components/ui/icons';
  import type { RootInfo, ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import { readWhole, viewerStatus } from '$lib/viewers/files';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { appLook, lastView, type Lease } from '$lib/viewers/frames.svelte';
  import {
    NAME_MAX,
    TRANSFER_MAX,
    type Command,
    type FindResult,
    type FromFrame,
  } from '$lib/viewers/protocol';
  import { workspace } from '$lib/workspace';
  import { targetId } from '$lib/layout/strip';
  import BarGap from './BarGap.svelte';
  import BarValue from './BarValue.svelte';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import { keepsLine } from '../file/pane';
  import ViewerFrame from './ViewerFrame.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let {
    root,
    target,
    stat,
    onfacts,
    owner: tab,
    original = null,
  }: ViewerProps & {
    /** The tab, when the PDF is not the tab's own file (a converted office file). */
    owner?: string;
    /** The tab's own file, which Show in Explorer shows, when this PDF is a copy of it. */
    original?: { root: Pick<RootInfo, 'id'>; path: string } | null;
  } = $props();
  const t = i18n.t;

  let owner = $derived(tab ?? targetId('file', target));
  let shownIn = $derived(original ?? { root, path: target.path });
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
        ...appLook(),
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
  let shown = $derived(status === 'shown');

  void viewerStatus().then((s) => (available = s));

  const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

  $effect(() => {
    onfacts?.(view.pages > 0 ? [{ key: 'viewer.fact.pages', value: String(view.pages) }] : []);
  });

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

  /** The zoom the menu shows as picked. */
  let zoomPick = $derived(
    view.scale === 'auto' || view.scale === 'page-width' || view.scale === 'page-fit'
      ? view.scale
      : ZOOMS.includes(Number(view.scale))
        ? view.scale
        : '',
  );

  let findText = $derived(
    !find || !query
      ? ''
      : find.total > 0
        ? t('frame.pdf.matches', { current: find.current, total: find.total })
        : find.result === 'pending'
          ? '…'
          : t('frame.pdf.noMatch'),
  );

  onDestroy(() => frame.destroy());
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex h-full min-h-0 flex-col" data-pdf-viewer={status} {onkeydown}>
  {#if available && !available.available}
    <CannotShow
      root={shownIn.root}
      path={shownIn.path}
      stat={original ? null : stat}
      text={available.reason === 'notBuilt'
        ? t('frame.unavailable.notBuilt')
        : t('frame.unavailable.noHandler')}
      data-viewer-unavailable={available.reason}
    />
  {:else}
    <!-- The pages scroll in their frame, where the app cannot see: the head keeps its line. -->
    <div class="relative min-h-0 flex-1 surface-card" {@attach available ? keepsLine : null}>
      {#if available}
        <ViewerFrame page="pdf" {owner} onmessage={(m) => frame.message(m)} {onlease} />
      {/if}
      {#if status === 'needPassword' || status === 'wrongPassword'}
        <form
          class="absolute inset-0 z-sticky flex items-center justify-center surface-card p-6"
          onsubmit={unlock}
          data-pdf-password
        >
          <div class="flex w-notice flex-col gap-3">
            <p class={status === 'wrongPassword' ? 'text-error' : undefined}>
              {status === 'wrongPassword' ? t('frame.pdf.wrongPassword') : t('frame.pdf.password')}
            </p>
            <Input
              type="password"
              autocomplete="off"
              aria-label={t('frame.pdf.passwordLabel')}
              bind:value={password}
            />
            <div class="flex justify-end">
              <Button type="submit" variant="primary">{t('frame.pdf.unlock')}</Button>
            </div>
          </div>
        </form>
      {:else if status === 'loading'}
        <div class="absolute inset-0 z-sticky flex surface-card">
          <LoadingState scale="page" />
        </div>
      {:else if status === 'failed'}
        <div class="absolute inset-0 z-sticky flex surface-card">
          <CannotShow
            root={shownIn.root}
            path={shownIn.path}
            stat={original ? null : stat}
            text={t(`frame.error.${error ?? 'render'}`)}
            failed
          />
        </div>
      {/if}
      {#if available && shown}
        <ViewerBar label="PDF">
          <IconButton
            size="md"
            icon={PanelLeft}
            label={t('frame.pdf.thumbs')}
            active={view.thumbs}
            onclick={() => send({ name: 'thumbs', show: !view.thumbs })}
            data-pdf-thumbs
          />
          <BarGap />
          <Input
            size="sm"
            class="w-12 text-center"
            aria-label={t('frame.pdf.pageNumber')}
            bind:value={pageInput}
            onkeydown={(e) => e.key === 'Enter' && goTo()}
            onblur={goTo}
            data-pdf-page
          />
          <BarValue>{t('frame.pdf.of', { pages: view.pages })}</BarValue>
          <BarGap />
          <IconButton
            size="md"
            icon={Minus}
            label={t('frame.pdf.zoomOut')}
            onclick={() => send({ name: 'zoom', to: 'out' })}
          />
          <Menu.Root kind="pick">
            <Menu.Trigger>
              {#snippet child({ props })}
                <Button
                  {...props}
                  size="strip"
                  variant="ghost"
                  aria-label={t('frame.pdf.zoom')}
                  data-pdf-zoom
                >
                  {view.percent}%
                </Button>
              {/snippet}
            </Menu.Trigger>
            <Menu.Content side="top" label={t('frame.pdf.zoom')}>
              <Menu.Picks
                value={zoomPick}
                onchange={(v) =>
                  send({
                    name: 'zoom',
                    to: v === 'auto' || v === 'page-width' || v === 'page-fit' ? v : Number(v),
                  })}
              >
                <Menu.Pick value="auto">{t('frame.pdf.zoomAuto')}</Menu.Pick>
                <Menu.Pick value="page-width">{t('frame.pdf.zoomWidth')}</Menu.Pick>
                <Menu.Pick value="page-fit">{t('frame.pdf.zoomFit')}</Menu.Pick>
                {#each ZOOMS as z (z)}
                  <Menu.Pick value={String(z)}>{Math.round(z * 100)}%</Menu.Pick>
                {/each}
              </Menu.Picks>
            </Menu.Content>
          </Menu.Root>
          <IconButton
            size="md"
            icon={Plus}
            label={t('frame.pdf.zoomIn')}
            onclick={() => send({ name: 'zoom', to: 'in' })}
          />
          <IconButton
            size="md"
            icon={RotateCw}
            label={t('frame.pdf.rotate')}
            onclick={() => send({ name: 'rotate' })}
          />
          <BarGap />
          <Input
            bind:ref={findInput}
            size="sm"
            class="w-field-sm"
            placeholder={t('frame.pdf.find')}
            aria-label={t('frame.pdf.find')}
            bind:value={query}
            oninput={() => runFind(false, false)}
            onkeydown={(e) => {
              if (e.key === 'Enter') runFind(e.shiftKey, true);
              else if (e.key === 'Escape') clearFind();
            }}
            data-pdf-find
          >
            {#snippet leading()}<Search size={14} class="text-faint" />{/snippet}
          </Input>
          {#if findText}<BarValue>{findText}</BarValue>{/if}
          <IconButton
            size="md"
            icon={ChevronUp}
            label={t('frame.pdf.findPrevious')}
            disabled={!query}
            onclick={() => runFind(true, true)}
          />
          <IconButton
            size="md"
            icon={ChevronDown}
            label={t('frame.pdf.findNext')}
            disabled={!query}
            onclick={() => runFind(false, true)}
          />
        </ViewerBar>
      {/if}
    </div>
    <ViewerNote notes={streamed ? [{ id: 'streamed', text: t('frame.pdf.streamed') }] : []} />
  {/if}
</div>
