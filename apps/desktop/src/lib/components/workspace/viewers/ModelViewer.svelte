<script lang="ts">
  // A 3D model (W5-04; ide-program §2.8): glTF, GLB, OBJ with its MTL, STL, PLY, FBX and 3MF,
  // drawn by three.js in a viewer frame's worker, which has no IPC and no network (ADR 0022).
  // This side reads the file through the guard and transfers the bytes; above 64 MiB the frame
  // gets a capability URL for this one file. The buffers, materials and textures beside the
  // model are read here too, on the frame's request, inside the same root only.
  //
  // Above 200 MB it asks first, above 1 GB it refuses; the frame has its own caps on what is
  // inside. It shows only the numbers and states the frame reports: the names of textures
  // that were not used are listed by the frame itself.
  import Axis3d from '@lucide/svelte/icons/axis-3d';
  import Box from '@lucide/svelte/icons/box';
  import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import Scan from '@lucide/svelte/icons/scan';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { onDestroy } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/tabs';
  import { cn } from '$lib/utils';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { readResource, readWhole, viewerStatus } from '$lib/viewers/files';
  import { appTheme, type Lease } from '$lib/viewers/frames.svelte';
  import {
    MODEL_MAX,
    MODEL_RESOURCES_ALL,
    MODEL_WARN,
    NAME_MAX,
    RESOURCE_COUNT_MAX,
    TRANSFER_MAX,
    type Command,
    type DocError,
    type FromFrame,
    type ModelBackground,
  } from '$lib/viewers/protocol';
  import { modelLoadLimit, textHead } from '$lib/viewers/model';
  import { formatLength, formatSize, shortNumber, UNITS, type Unit } from '$lib/viewers/units';
  import { workspace } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import { openTarget } from '$lib/workspace/open';
  import { hasSource } from '$lib/workspace/preview';
  import ViewerFrame from '../ViewerFrame.svelte';
  import HexViewer from './HexViewer.svelte';
  import { allowLarge, isAllowed, keepUnit, keptUnit } from './modelState';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;

  let owner = $derived(targetId('preview', target));
  let key = $derived(`${root.id}|${target.path}|${stat.version.tag}`);
  let name = $derived(target.path.split('/').pop() ?? '');
  let available = $state<ViewerStatus | null>(null);
  let facts = $state<Extract<FromFrame, { type: 'model' }> | null>(null);
  let limit = $state<Extract<FromFrame, { type: 'limit' }> | null>(null);
  let view = $state({
    wireframe: false,
    grid: true,
    axes: true,
    background: 'theme' as ModelBackground,
    up: 'y' as 'y' | 'z',
    notes: false,
  });
  // svelte-ignore state_referenced_locally
  let unit = $state<Unit>(keptUnit(key));
  let textual = $state(false);
  let bytes = $state(false);
  let confirmed = $state(false);
  let large = $derived(stat.size > MODEL_WARN);
  let refused = $derived(stat.size > MODEL_MAX);
  let allowed = $derived(!refused && (!large || confirmed || isAllowed(key)));
  /** Files asked for and bytes sent, per document. */
  let asked = { doc: 0, count: 0, bytes: 0 };

  void viewerStatus().then((s) => (available = s));

  const frame = new FrameDocument({
    key: () => key,
    on: onmessage,
    limit: () => modelLoadLimit(stat.size),
    async open(lease, doc, current) {
      asked = { doc, count: 0, bytes: 0 };
      facts = null;
      limit = null;
      revoke(lease);
      const base = {
        v: 1,
        type: 'open',
        doc,
        name: name.slice(0, NAME_MAX),
        size: stat.size,
        theme: appTheme(),
        state: null,
      } as const;
      if (stat.size <= TRANSFER_MAX) {
        const r = await readWhole(root, target.path, stat.size, TRANSFER_MAX);
        if (!r.ok) return r;
        textual = textHead(new Uint8Array(r.data));
        return { ok: true, message: { ...base, data: r.data, url: null }, transfer: [r.data] };
      }
      const r = await workspace.fsCapabilityUrl(root.id, target.path);
      if (r.status !== 'ok') return { ok: false, error: 'unreadable' };
      if (!current()) {
        void workspace.fsCapabilityRevoke(r.data).catch(() => {});
        return { ok: false, error: 'unreadable' };
      }
      lease.capability = r.data;
      return { ok: true, message: { ...base, data: null, url: r.data }, transfer: [] };
    },
  });
  let status = $derived(frame.status);
  let error = $derived(frame.error);

  function revoke(l: Lease): void {
    if (l.capability) void workspace.fsCapabilityRevoke(l.capability).catch(() => {});
    l.capability = null;
  }

  function onlease(l: Lease): void {
    l.onRelease = () => revoke(l);
    frame.attach(l);
  }

  /** Answers a request for a file beside the model, within this model's budget. */
  async function resource(doc: number, req: number, path: string): Promise<void> {
    const reply = (mime: string, data: ArrayBuffer | null) => {
      if (frame.lease?.doc === doc)
        frame.post({ v: 1, type: 'resource', doc, req, mime, data }, data ? [data] : []);
    };
    const left = MODEL_RESOURCES_ALL - asked.bytes;
    if (asked.doc !== doc || asked.count >= RESOURCE_COUNT_MAX || left <= 0) {
      reply('', null);
      return;
    }
    asked.count += 1;
    const got = await readResource(root, target.path, path, 'model');
    if (!got || asked.doc !== doc || asked.bytes + got.data.byteLength > MODEL_RESOURCES_ALL) {
      reply('', null);
      return;
    }
    asked.bytes += got.data.byteLength;
    reply(got.mime, got.data);
  }

  function onmessage(m: FromFrame): void {
    switch (m.type) {
      case 'model':
        facts = m;
        return;
      case 'modelView':
        view = {
          wireframe: m.wireframe,
          grid: m.grid,
          axes: m.axes,
          background: m.background,
          up: m.up,
          notes: m.notes,
        };
        return;
      case 'limit':
        limit = m;
        return;
      case 'resource':
        void resource(m.doc, m.req, m.path);
        return;
      default:
        return;
    }
  }

  function send(command: Command): void {
    const l = frame.lease;
    if (l && status === 'shown') frame.post({ v: 1, type: 'command', doc: l.doc, command });
  }

  function errorText(e: DocError | null): string {
    if (e === 'tooComplex' && limit) {
      const show = limit.what === 'bytes' ? formatBytes : shortNumber;
      return t(`model3d.limit.${limit.what}`, { count: show(limit.value), cap: show(limit.cap) });
    }
    return e === 'invalid' ? t('model3d.error.invalid') : t(`frame.error.${e ?? 'render'}`);
  }

  function showAnyway(): void {
    allowLarge(key);
    confirmed = true;
  }

  let off = $derived(status !== 'shown');
  onDestroy(() => frame.destroy());
</script>

{#snippet elsewhere(message: string)}
  <div class="flex max-w-md flex-col items-center gap-3 text-center" role="status" data-model-message>
    <p class="text-[13px] text-muted-foreground">{message}</p>
    <div class="flex flex-wrap justify-center gap-2">
      {#if large && !refused && !allowed}
        <button
          type="button"
          class="rounded-md bg-primary px-3 py-1 text-[12.5px] text-primary-foreground"
          onclick={showAnyway}
          data-model-show-anyway
        >
          {t('model3d.showAnyway')}
        </button>
      {/if}
      <button
        type="button"
        class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
        onclick={() => void openWith(root, target.path, 'default')}
        data-model-open-with
      >
        {t('paths.menu.defaultApp')}
      </button>
      <button
        type="button"
        class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
        onclick={() => void openWith(root, target.path, 'explorer')}
      >
        {t('paths.menu.explorer')}
      </button>
      <button
        type="button"
        class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
        onclick={() => (bytes = true)}
      >
        {t('preview.external.bytes')}
      </button>
    </div>
  </div>
{/snippet}

{#snippet toggle(label: string, on: boolean, Icon: typeof Box, command: Command, id: string)}
  <button
    type="button"
    class={cn(
      'grid size-6 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40',
      on && !off && 'bg-hover text-foreground',
    )}
    aria-label={label}
    title={label}
    aria-pressed={on}
    disabled={off}
    onclick={() => send(command)}
    data-model-toggle={id}
  >
    <Icon class="size-3.5" />
  </button>
{/snippet}

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div
    class="flex h-full min-h-0 flex-col"
    data-model-viewer={allowed ? status : refused ? 'refused' : 'ask'}
  >
    {#if available && !available.available}
      <div class="grid flex-1 place-items-center p-8" data-viewer-unavailable={available.reason}>
        {@render elsewhere(
          available.reason === 'notBuilt'
            ? t('frame.unavailable.notBuilt')
            : t('frame.unavailable.noHandler'),
        )}
      </div>
    {:else if refused}
      <div class="grid flex-1 place-items-center p-8">
        {@render elsewhere(t('model3d.refused', { size: `${(stat.size / 2 ** 30).toFixed(2)} GB` }))}
      </div>
    {:else if !allowed}
      <div class="grid flex-1 place-items-center p-8">
        {@render elsewhere(t('model3d.large', { size: formatBytes(stat.size) }))}
      </div>
    {:else}
      <div
        class="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2 text-[12px] text-muted-foreground tabular-nums"
        role="toolbar"
        aria-label={t('model3d.title')}
      >
        <button
          type="button"
          class="grid size-6 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40"
          aria-label={t('model3d.reset')}
          title={t('model3d.reset')}
          disabled={off}
          onclick={() => send({ name: 'fit' })}
          data-model-reset
        >
          <Scan class="size-3.5" />
        </button>
        <button
          type="button"
          class="grid size-6 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40"
          aria-label={t('model3d.zoomOut')}
          title={t('model3d.zoomOut')}
          disabled={off}
          onclick={() => send({ name: 'zoom', to: 'out' })}
        >
          <Minus class="size-3.5" />
        </button>
        <button
          type="button"
          class="grid size-6 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40"
          aria-label={t('model3d.zoomIn')}
          title={t('model3d.zoomIn')}
          disabled={off}
          onclick={() => send({ name: 'zoom', to: 'in' })}
        >
          <Plus class="size-3.5" />
        </button>
        <span class="mx-1 h-4 w-px bg-border"></span>
        {@render toggle(
          t('model3d.wireframe'),
          view.wireframe,
          Box,
          { name: 'wireframe', on: !view.wireframe },
          'wireframe',
        )}
        {@render toggle(t('model3d.grid'), view.grid, Grid3x3, { name: 'grid', on: !view.grid }, 'grid')}
        {@render toggle(t('model3d.axes'), view.axes, Axis3d, { name: 'axes', on: !view.axes }, 'axes')}
        <span class="mx-1 h-4 w-px bg-border"></span>
        <select
          class="h-6 rounded border border-border bg-background px-1 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-40"
          aria-label={t('model3d.up')}
          title={t('model3d.up')}
          disabled={off}
          value={view.up}
          onchange={(e) => send({ name: 'up', axis: e.currentTarget.value === 'z' ? 'z' : 'y' })}
          data-model-up
        >
          <option value="y">{t('model3d.upY')}</option>
          <option value="z">{t('model3d.upZ')}</option>
        </select>
        <select
          class="h-6 rounded border border-border bg-background px-1 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-40"
          aria-label={t('model3d.background')}
          title={t('model3d.background')}
          disabled={off}
          value={view.background}
          onchange={(e) => {
            const to = e.currentTarget.value;
            send({ name: 'background', to: to === 'light' || to === 'dark' ? to : 'theme' });
          }}
          data-model-background
        >
          <option value="theme">{t('model3d.backgroundTheme')}</option>
          <option value="light">{t('model3d.backgroundLight')}</option>
          <option value="dark">{t('model3d.backgroundDark')}</option>
        </select>
        <select
          class="h-6 rounded border border-border bg-background px-1 text-[12px] text-foreground outline-none focus:border-ring disabled:opacity-40"
          aria-label={t('model3d.units')}
          title={facts && facts.metersPerUnit === null ? t('model3d.unitsUnknown') : t('model3d.units')}
          disabled={!facts}
          bind:value={unit}
          onchange={() => keepUnit(key, unit)}
          data-model-units
        >
          {#each UNITS as u (u)}
            <option value={u}>{u === 'file' ? t('model3d.unitsFile') : u}</option>
          {/each}
        </select>
        <span class="flex-1"></span>
        {#if facts && facts.noted > 0}
          <button
            type="button"
            class={cn(
              'flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] text-state-attention hover:bg-hover',
              view.notes && 'bg-hover',
            )}
            aria-pressed={view.notes}
            onclick={() => send({ name: 'notes', show: !view.notes })}
            data-model-notes={facts.noted}
          >
            <TriangleAlert class="size-3.5" />
            {facts.noted === 1 ? t('model3d.notedOne') : t('model3d.noted', { count: facts.noted })}
          </button>
        {/if}
      </div>
      <div class="relative min-h-0 flex-1 bg-code">
        {#if available}
          <ViewerFrame page="model" {owner} onmessage={(m) => frame.message(m)} {onlease} />
        {/if}
        {#if status === 'loading'}
          <div
            class="pointer-events-none absolute inset-0 z-[2] grid place-items-center bg-code"
            role="status"
          >
            <p class="text-[13px] text-muted-foreground">{t('frame.loading')}</p>
          </div>
        {:else if status === 'failed'}
          <div
            class="absolute inset-0 z-[2] grid place-items-center bg-code p-8"
            data-model-error={error ?? 'render'}
          >
            {@render elsewhere(errorText(error))}
          </div>
        {/if}
      </div>
      <footer
        class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
        data-model-facts
      >
        {#if facts}
          {#if facts.triangles > 0}
            <span data-model-triangles={facts.triangles}>
              {t('model3d.triangles', { count: facts.triangles.toLocaleString('en') })}
            </span>
            <span>·</span>
          {/if}
          {#if facts.points > 0}
            <span>{t('model3d.points', { count: facts.points.toLocaleString('en') })}</span><span>·</span>
          {/if}
          <span>{t('model3d.vertices', { count: facts.vertices.toLocaleString('en') })}</span>
          <span>·</span>
          <span data-model-size title={t('model3d.size')}>
            {formatSize(facts.size, facts.metersPerUnit, unit)}
          </span>
          {#if view.grid && facts.grid > 0}
            <span>·</span>
            <span>
              {t('model3d.gridStep', { step: formatLength(facts.grid, facts.metersPerUnit, unit) })}
            </span>
          {/if}
          {#if facts.dropped > 0}
            <span>·</span>
            <span class="text-state-attention" data-model-dropped={facts.dropped}>
              {t('model3d.dropped', { count: facts.dropped.toLocaleString('en') })}
            </span>
          {/if}
        {/if}
        <span class="flex-1"></span>
        {#if textual && !hasSource('model', name)}
          <button
            type="button"
            class="rounded px-1 hover:bg-hover hover:text-foreground"
            onclick={() => openTarget(target, stat, { asText: true, keep: true })}
          >
            {t('preview.openAsText')}
          </button>
          <span>·</span>
        {/if}
        <span>{formatBytes(stat.size)}</span>
        {#if facts}
          <span>·</span>
          <span data-model-format>{facts.format.toUpperCase()}</span>
        {/if}
      </footer>
    {/if}
  </div>
{/if}
