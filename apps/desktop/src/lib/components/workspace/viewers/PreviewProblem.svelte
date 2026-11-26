<script lang="ts">
  // Why a file is not shown (W5-05), and what to do instead, on a click: its default app (the
  // core refuses executables and scripts), Explorer, or its bytes.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { defaultAppAllows, openWith } from '$lib/workspace/external';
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
  /** The core's answer: never programs and scripts. */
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
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="grid h-full place-items-center p-8" data-preview-problem={code ?? 'other'}>
    <div class="flex max-w-md flex-col items-center gap-3 text-center">
      <p class="text-base break-all text-fg">{name}</p>
      <p class="text-base text-muted" role="status">{words}</p>
      <div class="flex flex-wrap justify-center gap-2 pt-1">
        {#if defaultApp}
          <button
            type="button"
            class="rounded-sm bg-primary px-3 py-1 text-label text-on-primary transition-colors hover:bg-primary-hover active:bg-primary-hover"
            onclick={() => void openWith(props.root, props.target.path, 'default')}
          >
            {t('paths.menu.defaultApp')}
          </button>
        {/if}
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
