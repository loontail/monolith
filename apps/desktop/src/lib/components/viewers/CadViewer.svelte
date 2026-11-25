<script lang="ts">
  // STEP, IGES and BREP (W5-04; L12, U5): drawing them needs a CAD kernel, and the free one is
  // LGPL, so Monolith has none. The tab says so and offers, on a click, the user's own FreeCAD
  // when one is installed, the default app, or the file's text or bytes.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CadStatus } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { openWith } from '$lib/workspace/external';
  import type { ViewerProps } from './types';
  import HexViewer from './HexViewer.svelte';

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
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div
    class="grid h-full place-items-center p-8"
    data-cad-viewer={cad ? (cad.installed ? 'installed' : 'missing') : 'loading'}
  >
    <div class="flex max-w-md flex-col items-center gap-3 text-center">
      <p class="text-base text-fg">{name}</p>
      <p class="text-label text-faint tabular-nums">
        {formatBytes(props.stat.size)}
        {#if props.stat.mtimeMs > 0}· {new Date(props.stat.mtimeMs).toLocaleString()}{/if}
      </p>
      <p class="text-base text-muted">
        {cad?.installed ? t('model3d.cad.installed') : t('model3d.cad.missing')}
      </p>
      <div class="flex flex-wrap justify-center gap-2 pt-1">
        {#if cad?.installed}
          <button
            type="button"
            class="rounded-sm bg-primary px-3 py-1 text-label text-on-primary transition-colors hover:bg-primary-hover active:bg-primary-hover"
            onclick={() => void openWith(props.root, props.target.path, 'freecad')}
            data-open-freecad
          >
            {t('model3d.cad.open', { app })}
          </button>
        {/if}
        <button
          type="button"
          class="rounded-sm border border-line px-3 py-1 text-label text-nav hover:bg-hover"
          onclick={() => void openWith(props.root, props.target.path, 'default')}
        >
          {t('paths.menu.defaultApp')}
        </button>
        <button
          type="button"
          class="rounded-sm border border-line px-3 py-1 text-label text-nav hover:bg-hover"
          onclick={() => void openWith(props.root, props.target.path, 'explorer')}
        >
          {t('paths.menu.explorer')}
        </button>
        <button
          type="button"
          class="rounded-sm border border-line px-3 py-1 text-label text-nav hover:bg-hover"
          onclick={() => (bytes = true)}
        >
          {t('preview.external.bytes')}
        </button>
      </div>
    </div>
  </div>
{/if}
