<script lang="ts">
  // A file only its own app shows here (W3-06b): PDF and HTML wait for W4-01's frames;
  // office files, archives, fonts, 3D and other images for W5-04 and W5-05. The tab says
  // what the file is and offers, on a click: its default app (the core refuses executables
  // and scripts), Explorer, or its bytes.
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openWith } from '$lib/workspace/external';
  import type { ViewerProps } from './types';
  import HexViewer from './HexViewer.svelte';

  let props: ViewerProps = $props();
  const t = i18n.t;
  let bytes = $state(false);
  let name = $derived(props.target.path.split('/').pop() || props.target.base);
</script>

{#if bytes}
  <HexViewer {...props} />
{:else}
  <div class="grid h-full place-items-center p-8" data-external-viewer={props.stat.kind}>
    <div class="flex max-w-md flex-col items-center gap-3 text-center">
      <p class="text-[14px] text-foreground">{name}</p>
      <p class="text-[12.5px] text-faint tabular-nums">
        {props.stat.mime || props.stat.kind} · {formatBytes(props.stat.size)}
        {#if props.stat.mtimeMs > 0}· {new Date(props.stat.mtimeMs).toLocaleString()}{/if}
      </p>
      <p class="text-[13px] text-muted-foreground">{t('preview.external.note')}</p>
      <div class="flex flex-wrap justify-center gap-2 pt-1">
        <button
          type="button"
          class="rounded-md bg-primary px-3 py-1 text-[12.5px] text-primary-foreground"
          onclick={() => void openWith(props.root, props.target.path, 'default')}
        >
          {t('paths.menu.defaultApp')}
        </button>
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
