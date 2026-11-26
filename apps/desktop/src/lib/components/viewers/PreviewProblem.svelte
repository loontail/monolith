<script lang="ts">
  // Why a file is not shown (W5-05; files-editor.md 2.11): a centred block with one action, its
  // default app (only where the core opens it: never programs and scripts), or else its bytes.
  // Explorer and the other apps are in the file popover.
  import { EmptyState, ErrorState } from '$lib/components/ui';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { defaultAppAllows, openWith } from '$lib/workspace/external';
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
  /** The core's answer for this name (`defaultAppAllows`). */
  let defaultApp = $state(false);
  $effect(() => {
    let alive = true;
    void defaultAppAllows(name).then((ok) => {
      if (alive) defaultApp = ok;
    });
    return () => {
      alive = false;
    };
  });
  let actions = $derived(
    defaultApp
      ? [
          {
            label: t('paths.menu.defaultApp'),
            onclick: () => void openWith(props.root, props.target.path, 'default'),
          },
        ]
      : [{ label: t('preview.external.bytes'), onclick: () => (bytes = true) }],
  );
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
