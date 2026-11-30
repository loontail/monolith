<script lang="ts">
  // Why a file is not shown: the page that says which limit it is past, with its bytes on a click,
  // then Show in Explorer.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problemKey } from '$lib/workspace/previewData';
  import CannotShow from './CannotShow.svelte';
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
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-preview-problem={code ?? 'other'}>
    <CannotShow
      root={props.root}
      path={props.target.path}
      {name}
      stat={props.stat}
      text={words}
      failed={code === null || !CALM.has(code)}
      action={{ label: t('preview.external.bytes'), onclick: () => (bytes = true) }}
    />
  </div>
{/if}
