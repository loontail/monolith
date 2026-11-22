<script lang="ts">
  // A chat's live state as a pill: icon plus text, never hue alone (ui-v2 3).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { i18n } from '$lib/i18n/index.svelte';
  import { PILL_LABEL, type SessionPill } from '$lib/sessions/state';
  import { cn } from '$lib/utils';

  let { pill }: { pill: SessionPill } = $props();
  const t = i18n.t;
</script>

<span
  class={cn(
    'inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11.5px] leading-none font-medium whitespace-nowrap',
    pill === 'needsYou' && 'border-state-attention/40 bg-state-attention/10 text-state-attention',
    pill === 'error' && 'border-state-error/40 bg-state-error/10 text-state-error',
    (pill === 'working' || pill === 'starting') && 'border-border-strong text-foreground',
    (pill === 'idle' || pill === 'exited') && 'border-border text-muted-foreground',
  )}
  data-pill={pill}
>
  {#if pill === 'starting'}
    <LoaderCircle class="size-3 animate-spin" />
  {:else if pill === 'working'}
    <span class="pulse size-1.5 rounded-full bg-state-working"></span>
  {:else if pill === 'needsYou'}
    <CircleAlert class="size-3" strokeWidth={2.5} />
  {:else if pill === 'error'}
    <CircleX class="size-3" strokeWidth={2.5} />
  {:else if pill === 'exited'}
    <span class="size-1.5 rounded-full border-[1.5px] border-faint"></span>
  {:else}
    <span class="size-1.5 rounded-full bg-state-idle"></span>
  {/if}
  {t(PILL_LABEL[pill])}
</span>

<style>
  .pulse {
    animation: pulse 1.6s var(--ease) infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--state-working) 35%, transparent);
    }
    50% {
      opacity: 0.5;
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--state-working) 0%, transparent);
    }
  }
</style>
