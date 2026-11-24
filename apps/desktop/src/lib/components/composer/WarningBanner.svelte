<script lang="ts">
  // The persistent banner of BT-05 above the chat's composer: Dardanus's files for the chat
  // changed while it ran, or it hit an internal error. While the process runs it offers Stop
  // (the user's click; the next message resumes the chat). It names no account (C5).
  import ShieldAlert from '@lucide/svelte/icons/shield-alert';
  import Square from '@lucide/svelte/icons/square';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { BannerCode } from '$lib/stores/alerts.svelte';

  let {
    code,
    running,
    stopping = false,
    onStop,
  }: {
    code: BannerCode;
    /** The chat's process runs (Stop is offered). */
    running: boolean;
    stopping?: boolean;
    onStop: () => void;
  } = $props();
  const t = i18n.t;
</script>

<div
  class="mb-2 flex items-start gap-3 rounded-xl border border-state-error/40 bg-card px-3.5 py-3"
  role="alert"
  data-warning-banner={code}
>
  <ShieldAlert class="mt-0.5 size-4 shrink-0 text-state-error" aria-hidden="true" />
  <div class="min-w-0 flex-1">
    <p class="text-[13.5px] leading-5 font-medium text-foreground">
      {code === 'internalError'
        ? t('composer.banner.internalError.title')
        : t('composer.banner.runtimeFilesChanged.title')}
    </p>
    <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {code === 'internalError'
        ? t('composer.banner.internalError.body')
        : t('composer.banner.runtimeFilesChanged.body')}
    </p>
  </div>
  {#if running}
    <Button size="sm" variant="outline" disabled={stopping} onclick={onStop}>
      <Square class="size-3 fill-current" />{t('composer.banner.stop')}
    </Button>
  {/if}
</div>
