<script lang="ts">
  // The outcome of an action the user just took, bottom right: for a few seconds, an error until
  // it is closed. Cards that wait for an answer (NOTICE_CARDS: the language-server prompt) sit
  // above them.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Info from '@lucide/svelte/icons/info';
  import X from '@lucide/svelte/icons/x';
  import { fly } from 'svelte/transition';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { inMs, outMs } from '$lib/motion';
  import { overlay } from '$lib/overlays.svelte';
  import { notices } from '$lib/stores';
  import { NOTICE_MS, whileShown, type Notice } from '$lib/stores/notices.svelte';
  import { NOTICE_CARDS } from './notices/slots';

  const t = i18n.t;

  function autoDismiss(_node: HTMLElement, notice: Notice) {
    if (notice.sticky) return;
    return { destroy: whileShown(() => notices.dismiss(notice.id), NOTICE_MS) };
  }
</script>

<div
  class="pointer-events-none fixed right-4 bottom-4 z-notice flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2"
  data-notices
  {@attach overlay('notice', 8)}
>
  {#each NOTICE_CARDS as card (card.id)}
    <card.component />
  {/each}
  {#each notices.items as notice (notice.id)}
    <div
      use:autoDismiss={notice}
      in:fly={{ y: 8, duration: inMs() }}
      out:fly={{ y: 8, duration: outMs() }}
      role={notice.kind === 'error' ? 'alert' : 'status'}
      data-overlay="notice"
      class="pointer-events-auto flex items-start gap-2.5 rounded-md border border-line-strong surface-card py-2.5 pr-2 pl-3 text-base text-nav shadow-pop"
    >
      {#if notice.kind === 'error'}
        <CircleAlert class="mt-0.5 size-4 shrink-0 text-error" />
      {:else}
        <Info class="mt-0.5 size-4 shrink-0 text-muted" />
      {/if}
      <p class="min-w-0 flex-1 leading-5 select-text">{notice.text}</p>
      {#if notice.action}
        <Button size="sm" variant="ghost" class="-my-1" onclick={() => notices.act(notice.id)}>
          {notice.action.label}
        </Button>
      {/if}
      <button
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-fg"
        aria-label={t('common.dismiss')}
        onclick={() => notices.dismiss(notice.id)}
      >
        <X class="size-3.5" />
      </button>
    </div>
  {/each}
</div>
