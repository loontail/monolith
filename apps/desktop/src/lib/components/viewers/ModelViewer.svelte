<script lang="ts">
  // A 3D model: glTF, GLB, OBJ with its MTL, STL, PLY, FBX and 3MF,
  // drawn by three.js in a viewer frame's worker, which has no IPC and no network. This
  // side reads the file through the guard and transfers the bytes; above 64 MiB the frame gets a
  // capability URL for this one file. The buffers, materials and textures beside the model are read
  // here too, on the frame's request, inside the same root only.
  //
  // Above 200 MB it asks first, above 1 GB it refuses; the frame has its own caps on what is inside.
  // It shows only the numbers and states the frame reports: the names of textures that were not used
  // are listed by the frame itself. The view cube, top right, turns with the camera and asks for
  // the views of its faces, edges and corners; under it Fit and the up axis. The status line holds
  // the model's size (in the units picked beside it), its triangles and the grid's step, then the
  // switches of wireframe, grid and axes, the background and the units. The size, triangles, points
  // and units go to the file popover too. A new version on disk is drawn again.
  import { onDestroy } from 'svelte';
  import { Button, IconButton, LoadingState, Menu } from '$lib/components/ui';
  import { Axis3d, Box, Grid3x3 } from '$lib/components/ui/icons';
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
  import { fileUnit, formatLength, formatSize, shortNumber, UNITS, type Unit } from '$lib/viewers/units';
  import type { Toward } from '$lib/viewers/viewCube';
  import { workspace } from '$lib/workspace';
  import BarGap from './BarGap.svelte';
  import CannotShow from './CannotShow.svelte';
  import { allowLarge, isAllowed, keepUnit, keptUnit } from './modelState';
  import type { ViewerProps } from './types';
  import ViewCube from './ViewCube.svelte';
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
  /** Where the camera looks from, for the cube. */
  let camera = $state<{ theta: number; phi: number } | null>(null);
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
      camera = null;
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
      case 'camera':
        camera = { theta: m.theta, phi: m.phi };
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
      { key: 'viewer.fact.units', value: known ? unitShown : t('model3d.unitsUnknown') },
    ]);
  });

  /**
   * The units the sizes are in, as the status line names them: one picked, the file's own, or none
   * where the format names none (STL, OBJ, PLY: bare numbers until a unit is picked for them).
   */
  let unitShown = $derived.by(() => {
    if (unit !== 'file') return unit;
    if (facts?.metersPerUnit == null) return t('model3d.unitsNone');
    return fileUnit(facts.metersPerUnit) || t('model3d.unitsFileShort');
  });
  /** A pick of the units menu: the first is the file's own unit, or none where it names none. */
  function unitPick(u: Unit): string {
    if (u !== 'file') return u;
    if (facts?.metersPerUnit == null) return t('model3d.unitsNone');
    const own = fileUnit(facts.metersPerUnit);
    return own ? t('model3d.unitsFile', { unit: own }) : t('model3d.unitsFileShort');
  }
  const BACKGROUNDS: readonly ModelBackground[] = ['theme', 'light', 'dark'];
  const BACKGROUND_WORDS = {
    theme: 'model3d.backgroundTheme',
    light: 'model3d.backgroundLight',
    dark: 'model3d.backgroundDark',
  } as const;

  let notes = $derived.by(() => {
    const out: { id: string; text: string }[] = [];
    if (!facts) return out;
    out.push({ id: 'size', text: formatSize(facts.size, facts.metersPerUnit, unit) });
    if (facts.triangles > 0)
      out.push({
        id: 'triangles',
        text: t('model3d.triangles', { count: facts.triangles.toLocaleString('en') }),
      });
    else if (facts.points > 0)
      out.push({ id: 'points', text: t('model3d.points', { count: facts.points.toLocaleString('en') }) });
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

{#snippet statusEnd()}
  <IconButton
    size="xs"
    variant="toggle"
    icon={Box}
    label={t('model3d.wireframe')}
    active={view.wireframe}
    disabled={off}
    tip="top"
    onclick={() => send({ name: 'wireframe', on: !view.wireframe })}
    data-model-toggle="wireframe"
  />
  <IconButton
    size="xs"
    variant="toggle"
    icon={Grid3x3}
    label={t('model3d.grid')}
    active={view.grid}
    disabled={off}
    tip="top"
    onclick={() => send({ name: 'grid', on: !view.grid })}
    data-model-toggle="grid"
  />
  <IconButton
    size="xs"
    variant="toggle"
    icon={Axis3d}
    label={t('model3d.axes')}
    active={view.axes}
    disabled={off}
    tip="top"
    onclick={() => send({ name: 'axes', on: !view.axes })}
    data-model-toggle="axes"
  />
  <BarGap />
  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props: trigger })}
        <Button {...trigger} size="sm" variant="ghost" chevron disabled={off} data-model-background>
          {t('model3d.backgroundIs', { name: t(BACKGROUND_WORDS[view.background]) })}
        </Button>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content side="top" align="end" label={t('model3d.background')}>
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
          chevron
          aria-label={t('model3d.units')}
          data-model-units
        >
          {unitShown}
        </Button>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content side="top" align="end" label={t('model3d.units')}>
      <Menu.Label>
        {facts?.metersPerUnit == null ? t('model3d.unitsUnknown') : t('model3d.sizesIn')}
      </Menu.Label>
      <Menu.Picks
        value={unit}
        onchange={(u) => {
          unit = u as Unit;
          keepUnit(key, unit);
        }}
      >
        {#each UNITS as u (u)}
          <Menu.Pick value={u}>{unitPick(u)}</Menu.Pick>
        {/each}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<div class="flex h-full min-h-0 flex-col" data-model-viewer={allowed ? status : refused ? 'refused' : 'ask'}>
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
  {:else if refused}
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={t('model3d.refused', { size: `${(stat.size / 2 ** 30).toFixed(2)} GB` })}
      data-model-message
    />
  {:else if !allowed}
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={t('model3d.large', { size: formatBytes(stat.size) })}
      action={{ label: t('model3d.showAnyway'), onclick: showAnyway }}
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
          <CannotShow {root} path={target.path} {stat} text={errorText(error)} failed />
        </div>
      {/if}
      {#if available && status === 'shown' && camera}
        <ViewCube
          theta={camera.theta}
          phi={camera.phi}
          up={view.up}
          disabled={off}
          onview={(toward: Toward) => send({ name: 'view', x: toward[0], y: toward[1], z: toward[2] })}
          onfit={() => send({ name: 'fit' })}
          onturn={() => send({ name: 'up', axis: view.up === 'y' ? 'z' : 'y' })}
        />
      {/if}
    </div>
    <ViewerNote
      {notes}
      label={t('model3d.status')}
      action={facts && facts.noted > 0
        ? { label: t('model3d.listNoted'), onclick: () => send({ name: 'notes', show: !view.notes }) }
        : null}
      end={facts ? statusEnd : undefined}
    />
  {/if}
</div>
