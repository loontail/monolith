<script lang="ts">
  // STEP, IGES and BREP (W5-04; files-editor.md 2.11; L12, U5): drawing them needs a CAD kernel, and
  // the free one is LGPL, so Monolith has none. A centred block says so and offers, on a click, the
  // user's own FreeCAD when one is installed, the default app, Explorer, or the file's bytes.
  import { EmptyState, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CadStatus } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let cad = $state<CadStatus | null>(null);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);

  // Asked each time the tab shows: FreeCAD may have been installed meanwhile.
  $effect(() => {
    if (!props.visible) return;
    let alive = true;
    workspace
      .cadStatus()
      .then((r) => {
        if (alive) cad = r.status === 'ok' ? r.data : { installed: false, version: null };
      })
      .catch(() => {
        if (alive) cad = { installed: false, version: null };
      });
    return () => {
      alive = false;
    };
  });

  let app = $derived(cad?.version ? `FreeCAD ${cad.version}` : 'FreeCAD');
  let actions = $derived([
    ...(cad?.installed
      ? [
          {
            label: t('model3d.cad.open', { app }),
            onclick: () => void openWith(props.root, props.target.path, 'freecad'),
          },
        ]
      : []),
    {
      label: t('paths.menu.defaultApp'),
      onclick: () => void openWith(props.root, props.target.path, 'default'),
    },
    {
      label: t('paths.menu.explorer'),
      onclick: () => void openWith(props.root, props.target.path, 'explorer'),
    },
    { label: t('preview.external.bytes'), onclick: () => (bytes = true) },
  ]);
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div
    class="flex h-full min-h-0 flex-col"
    data-cad-viewer={cad ? (cad.installed ? 'installed' : 'missing') : 'loading'}
  >
    {#if cad}
      <EmptyState
        scale="page"
        title={name}
        text={cad.installed ? t('model3d.cad.installed') : t('model3d.cad.missing')}
        {actions}
      />
    {:else}
      <LoadingState scale="page" />
    {/if}
  </div>
{/if}
