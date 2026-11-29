<script lang="ts">
  // A file Monolith does not show yet: a centred block that says what it is, with [Show in Explorer]
  // and its bytes. Type and size are the file popover's.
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
  <div class="flex h-full min-h-0 flex-col" data-external-viewer={props.stat.kind}>
    <EmptyState scale="page" title={name} text={t('preview.external.note')} {actions} />
  </div>
{/if}
