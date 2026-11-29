<script lang="ts">
  // Why a file is not shown: a centred block with one action, its bytes. Explorer is in the file
  // popover.
  import { EmptyState, ErrorState } from '$lib/components/ui';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problemKey } from '$lib/workspace/previewData';
  import HexViewer from './HexViewer.svelte';
  import type { ViewerProps } from './types';

  let {
    code = null,
    message = null,
    ...props
  }: ViewerProps & { code?: string | null; message?: string | null } = $props();
  const t = i18n.t;

  /** What the file is, not what went wrong. */
  const CALM = new Set(['tooLarge', 'encrypted', 'unsupported']);

  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);
  let words = $derived(message ?? t(problemKey(code), { size: formatBytes(props.stat.size) }));
  let actions = $derived([{ label: t('preview.external.bytes'), onclick: () => (bytes = true) }]);
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-preview-problem={code ?? 'other'}>
    {#if code !== null && CALM.has(code)}
      <EmptyState scale="page" title={name} text={words} {actions} />
    {:else}
      <ErrorState scale="page" title={name} text={words} {actions} />
    {/if}
  </div>
{/if}
