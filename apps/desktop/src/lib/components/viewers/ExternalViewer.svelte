<script lang="ts">
  // A format Monolith does not show: CAD models (STEP, IGES, BREP, FreeCAD and the like: drawing them
  // needs a CAD kernel, and the free one is LGPL), and the images, archives and other files no viewer
  // reads. It says so, offers Show in Explorer, and the file's bytes on a click. Type and size are
  // the file popover's.
  import { i18n } from '$lib/i18n/index.svelte';
  import CannotShow from './CannotShow.svelte';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);
  let cad = $derived(props.viewer === 'cad');
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div
    class="flex h-full min-h-0 flex-col"
    data-external-viewer={cad ? 'cad' : props.stat.kind}
    data-cad-viewer={cad ? '' : undefined}
  >
    <CannotShow
      root={props.root}
      path={props.target.path}
      title={name}
      text={cad ? t('model3d.cad.note') : t('preview.external.note')}
      more={[{ label: t('preview.external.bytes'), onclick: () => (bytes = true) }]}
    />
  </div>
{/if}
