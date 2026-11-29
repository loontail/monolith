<script lang="ts">
  // STEP, IGES and BREP: drawing them needs a CAD kernel, and the free one is LGPL, so Monolith has
  // none. A centred block says so and offers, on a click, Explorer or the file's bytes.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { reveal } from '$lib/workspace/external';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);

  let actions = $derived([
    { label: t('file.do.reveal'), onclick: () => void reveal(props.root, props.target.path) },
    { label: t('preview.external.bytes'), onclick: () => (bytes = true) },
  ]);
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-cad-viewer>
    <EmptyState scale="page" title={name} text={t('model3d.cad.note')} {actions} />
  </div>
{/if}
