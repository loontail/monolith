<script lang="ts">
  // Why a file is not shown (W5-05), and what to do instead, on a click: its default app (the
  // core refuses executables and scripts), Explorer, or its bytes.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openWith } from '$lib/workspace/external';
  import { isExecutable } from '$lib/workspace/preview';
  import { problemKey } from '$lib/workspace/previewData';
  import type { ViewerProps } from './types';
  import HexViewer from './HexViewer.svelte';

  let {
    code = null,
    message = null,
    ...props
  }: ViewerProps & { code?: string | null; message?: string | null } = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);
  let words = $derived(message ?? t(problemKey(code), { size: formatBytes(props.stat.size) }));
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="grid h-full place-items-center p-8" data-preview-problem={code ?? 'other'}>
    <div class="flex max-w-md flex-col items-center gap-3 text-center">
      <p class="text-[14px] break-all text-foreground">{name}</p>
      <p class="text-[13px] text-muted-foreground" role="status">{words}</p>
      <div class="flex flex-wrap justify-center gap-2 pt-1">
        {#if !isExecutable(name)}
          <button
            type="button"
            class="rounded-md bg-primary px-3 py-1 text-[12.5px] text-primary-foreground"
            onclick={() => void openWith(props.root, props.target.path, 'default')}
          >
            {t('paths.menu.defaultApp')}
          </button>
        {/if}
        <button
          type="button"
          class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
          onclick={() => void openWith(props.root, props.target.path, 'explorer')}
        >
          {t('paths.menu.explorer')}
        </button>
        <button
          type="button"
          class="rounded-md border border-border px-3 py-1 text-[12.5px] text-body hover:bg-hover"
          onclick={() => (bytes = true)}
        >
          {t('preview.external.bytes')}
        </button>
      </div>
    </div>
  </div>
{/if}
