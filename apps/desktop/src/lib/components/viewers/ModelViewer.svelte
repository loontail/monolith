<script lang="ts">
  // A 3D model (W5-04; files-editor.md 2.11): glTF, GLB, OBJ with its MTL, STL, PLY, FBX and 3MF,
  // drawn by three.js in a viewer frame's worker, which has no IPC and no network (ADR 0022). This
  // side reads the file through the guard and transfers the bytes; above 64 MiB the frame gets a
  // capability URL for this one file. The buffers, materials and textures beside the model are read
  // here too, on the frame's request, inside the same root only.
  //
  // Above 200 MB it asks first, above 1 GB it refuses; the frame has its own caps on what is inside.
  // It shows only the numbers and states the frame reports: the names of textures that were not used
  // are listed by the frame itself. The bar: reset, zoom, wireframe, grid, axes, up axis, background,
  // units; the model's size, triangles, points and units go to the file popover. A new version on
  // disk is drawn again.
  import { onDestroy } from 'svelte';
  import { Button, EmptyState, ErrorState, IconButton, LoadingState, Menu } from '$lib/components/ui';
  import { Axis3d, Box, Grid3x3, Minus, PaintBucket, Plus, Ruler, Scan } from '$lib/components/ui/icons';
  import { formatBytes } from '$lib/chat/composer';
  import type { ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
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
  import { modelLoadLimit } from '$lib/viewers/model';
  import { formatLength, formatSize, shortNumber, UNITS, type Unit } from '$lib/viewers/units';
  import { workspace } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import BarGap from './BarGap.svelte';
  import { allowLarge, isAllowed, keepUnit, keptUnit } from './modelState';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerFrame from './ViewerFrame.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;

  let owner = $derived(targetId('file', target));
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

  $effect(() => {
    if (!facts) return onfacts?.([]);
    const known = facts.metersPerUnit !== null;
    onfacts?.([
      { key: 'viewer.fact.modelSize', value: formatSize(facts.size, facts.metersPerUnit, unit) },
      ...(facts.triangles > 0
        ? [{ key: 'viewer.fact.triangles' as const, value: facts.triangles.toLocaleString('en') }]
        : []),
      ...(facts.points > 0
        ? [{ key: 'viewer.fact.points' as const, value: facts.points.toLocaleString('en') }]
        : []),
      { key: 'viewer.fact.units', value: known ? unitText(unit) : t('model3d.unitsUnknown') },
      { key: 'viewer.fact.format', value: facts.format.toUpperCase() },
    ]);
  });

  const unitText = (u: Unit) => (u === 'file' ? t('model3d.unitsFile') : u);
  const BACKGROUNDS: readonly ModelBackground[] = ['theme', 'light', 'dark'];
  const BACKGROUND_WORDS = {
    theme: 'model3d.backgroundTheme',
    light: 'model3d.backgroundLight',
    dark: 'model3d.backgroundDark',
  } as const;

  /** The one thing to do where the model is not drawn: its own app. */
  let away = $derived({
    label: t('paths.menu.defaultApp'),
    onclick: () => void openWith(root, target.path, 'default'),
  });

  let notes = $derived.by(() => {
    const out: { id: string; text: string }[] = [];
    if (!facts) return out;
    if (view.grid && facts.grid > 0)
      out.push({
        id: 'grid',
        text: t('model3d.gridStep', { step: formatLength(facts.grid, facts.metersPerUnit, unit) }),
      });
    if (facts.dropped > 0)
      out.push({ id: 'dropped', text: t('model3d.dropped', { count: facts.dropped.toLocaleString('en') }) });
    if (facts.noted > 0)
      out.push({
        id: 'noted',
        text: facts.noted === 1 ? t('model3d.notedOne') : t('model3d.noted', { count: facts.noted }),
      });
    return out;
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-model-viewer={allowed ? status : refused ? 'refused' : 'ask'}>
  {#if available && !available.available}
    <EmptyState
      scale="page"
      text={available.reason === 'notBuilt'
        ? t('frame.unavailable.notBuilt')
        : t('frame.unavailable.noHandler')}
      actions={[away]}
      data-viewer-unavailable={available.reason}
    />
  {:else if refused}
    <EmptyState
      scale="page"
      text={t('model3d.refused', { size: `${(stat.size / 2 ** 30).toFixed(2)} GB` })}
      actions={[away]}
      data-model-message
    />
  {:else if !allowed}
    <EmptyState
      scale="page"
      text={t('model3d.large', { size: formatBytes(stat.size) })}
      actions={[{ label: t('model3d.showAnyway'), onclick: showAnyway }, away]}
      data-model-message
    />
  {:else}
    <div class="relative min-h-0 flex-1 surface-card">
      {#if available}
        <ViewerFrame page="model" {owner} onmessage={(m) => frame.message(m)} {onlease} />
      {/if}
      {#if status === 'loading'}
        <div class="absolute inset-0 z-sticky flex surface-card">
          <LoadingState scale="page" text={t('frame.loading')} />
        </div>
      {:else if status === 'failed'}
        <div class="absolute inset-0 z-sticky flex surface-card" data-model-error={error ?? 'render'}>
          <ErrorState scale="page" text={errorText(error)} actions={[away]} />
        </div>
      {/if}
      {#if available && status === 'shown'}
        <ViewerBar label={t('model3d.title')}>
          <IconButton
            size="sm"
            icon={Scan}
            label={t('model3d.reset')}
            disabled={off}
            onclick={() => send({ name: 'fit' })}
            data-model-reset
          />
          <IconButton
            size="sm"
            icon={Minus}
            label={t('model3d.zoomOut')}
            disabled={off}
            onclick={() => send({ name: 'zoom', to: 'out' })}
          />
          <IconButton
            size="sm"
            icon={Plus}
            label={t('model3d.zoomIn')}
            disabled={off}
            onclick={() => send({ name: 'zoom', to: 'in' })}
          />
          <BarGap />
          <IconButton
            size="sm"
            icon={Box}
            label={t('model3d.wireframe')}
            active={view.wireframe}
            disabled={off}
            onclick={() => send({ name: 'wireframe', on: !view.wireframe })}
            data-model-toggle="wireframe"
          />
          <IconButton
            size="sm"
            icon={Grid3x3}
            label={t('model3d.grid')}
            active={view.grid}
            disabled={off}
            onclick={() => send({ name: 'grid', on: !view.grid })}
            data-model-toggle="grid"
          />
          <IconButton
            size="sm"
            icon={Axis3d}
            label={t('model3d.axes')}
            active={view.axes}
            disabled={off}
            onclick={() => send({ name: 'axes', on: !view.axes })}
            data-model-toggle="axes"
          />
          <BarGap />
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('model3d.up')}
            disabled={off}
            onclick={() => send({ name: 'up', axis: view.up === 'y' ? 'z' : 'y' })}
            data-model-up={view.up}
          >
            {view.up === 'z' ? t('model3d.upZ') : t('model3d.upY')}
          </Button>
          <Menu.Root kind="pick">
            <Menu.Trigger>
              {#snippet child({ props: trigger })}
                <IconButton
                  {...trigger}
                  size="sm"
                  icon={PaintBucket}
                  label={t('model3d.background')}
                  disabled={off}
                  data-model-background
                />
              {/snippet}
            </Menu.Trigger>
            <Menu.Content side="top" label={t('model3d.background')}>
              <Menu.Picks
                value={view.background}
                onchange={(to) => send({ name: 'background', to: to as ModelBackground })}
              >
                {#each BACKGROUNDS as b (b)}
                  <Menu.Pick value={b}>{t(BACKGROUND_WORDS[b])}</Menu.Pick>
                {/each}
              </Menu.Picks>
            </Menu.Content>
          </Menu.Root>
          <Menu.Root kind="pick">
            <Menu.Trigger>
              {#snippet child({ props: trigger })}
                <Button
                  {...trigger}
                  size="sm"
                  variant="ghost"
                  icon={Ruler}
                  aria-label={t('model3d.units')}
                  disabled={!facts}
                  data-model-units
                >
                  {unitText(unit)}
                </Button>
              {/snippet}
            </Menu.Trigger>
            <Menu.Content side="top" label={t('model3d.units')}>
              <Menu.Picks
                value={unit}
                onchange={(u) => {
                  unit = u as Unit;
                  keepUnit(key, unit);
                }}
              >
                {#each UNITS as u (u)}
                  <Menu.Pick value={u}>{unitText(u)}</Menu.Pick>
                {/each}
              </Menu.Picks>
            </Menu.Content>
          </Menu.Root>
        </ViewerBar>
      {/if}
    </div>
    <ViewerNote
      {notes}
      action={facts && facts.noted > 0
        ? { label: t('model3d.listNoted'), onclick: () => send({ name: 'notes', show: !view.notes }) }
        : null}
    />
  {/if}
</div>
